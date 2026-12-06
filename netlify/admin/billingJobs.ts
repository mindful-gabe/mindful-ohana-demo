// P6 Admin Billing / Spark Bot Jobs route handler (§8, A6.4 row P6).
// Behind MIMA_BILLING_JOBS (TEST default ON, LIVE default OFF).
// Hard safety guarantees:
// - NEVER writes to LIVE Airtable base (appDemohSDeqkOvhL) or retired TEST base (appDemoXfbXttQwuX); zero Airtable writes at all.
// - NEVER sends any SMS, email, or Quo/Twilio message.
// - NEVER charges any card; TEST jobs are always marked test: true, dryRun: true; down payments stay blocked by default.
// - Webhook nudge (only when MIMA_BILLING_WEBHOOK_URL is configured) sends ONLY { jobId } with zero PII.
// - Admin routes enforce Gabe & Renee only (canOpenAdmin + MIMA_ADMIN_PEOPLE + fresh personal PIN + lockout on mutations).
// - Bot routes enforce constant-time X-Billing-Bot-Secret verification against MIMA_BILLING_BOT_SECRET.

import { randomBytes, timingSafeEqual } from 'node:crypto';
// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, createLockout, loadSecureConfig, lockId, parsePinHash, verifyPin, verifySession } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, coachSessionGuard, isDigitPin } from '../../server/coachPins.mjs';
import { canOpenAdmin } from '../../server/adminAccess.mjs';
import { flagDefaultsOn, flagOn } from '../../server/flagDefaults.mjs';
import {
  BILLING_JOBS_CONFIG,
  BILLING_JOB_ID_RE,
  buildJobReviewSummary,
  isMoneyJob,
  matchesConfirmPhrase,
  requiredConfirmPhrase,
  validateBillingJobDraftInput,
  type BillingJob,
  type BillingJobStatus,
} from '../../src/shared/billingJobs';

const BASE_PREFIX = '/admin-api/billing-jobs';
const PRODUCTION_BASE_ID = 'appDemohSDeqkOvhL';
const RETIRED_TEST_BASE_ID = 'appDemoXfbXttQwuX';
const MAX_BODY_BYTES = 16_384;
const MAX_INDEX_JOBS = 200;

export const BILLING_JOBS_FLAG = BILLING_JOBS_CONFIG.flag;
export const BILLING_JOBS_STORE_NAME = BILLING_JOBS_CONFIG.storeName;

const adminAppEnabled = (env: NodeJS.ProcessEnv) => flagOn(env, 'MIMA_ADMIN_APP', false);

/**
 * Local TEST-only default matching birthdaysEnabled / groupTextsEnabled:
 * explicit 0/off/false disables, explicit 1/on/true enables, unset enables only in TEST (unless MIMA_FLAG_DEFAULTS=0).
 * LIVE (production) defaults OFF.
 */
export function billingJobsEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_BILLING_JOBS ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

/**
 * Hard write/mutation guard: refuses production profile, production Airtable base, and retired TEST base,
 * even if MIMA_BILLING_JOBS=1 is forced in env.
 */
export function isBillingJobsMutationAllowed(
  env: NodeJS.ProcessEnv,
  cfg: { profile: string; baseId: string },
): boolean {
  if (!billingJobsEnabled(env, cfg.profile)) return false;
  if (cfg.profile !== 'test') return false;
  if (cfg.baseId === PRODUCTION_BASE_ID || cfg.baseId === RETIRED_TEST_BASE_ID) return false;
  return true;
}

export interface BillingJobsStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
}

interface JobsIndex {
  ids: string[];
  byClientRequestId: Record<string, string>;
}

export function createMemoryBillingJobsStore(): BillingJobsStore {
  const map = new Map<string, unknown>();
  return {
    async get<T = unknown>(key: string): Promise<T | null> {
      const value = map.get(key);
      return value === undefined ? null : (structuredClone(value) as T);
    },
    async set(key: string, value: unknown): Promise<void> {
      map.set(key, structuredClone(value));
    },
  };
}

export function createNetlifyBillingJobsStore(blobs: {
  get(key: string, opts: { type: 'json' }): Promise<unknown>;
  setJSON(key: string, value: unknown): Promise<unknown>;
}): BillingJobsStore {
  return {
    async get<T = unknown>(key: string): Promise<T | null> {
      const value = await blobs.get(key, { type: 'json' });
      return (value ?? null) as T | null;
    },
    async set(key: string, value: unknown): Promise<void> {
      await blobs.setJSON(key, value);
    },
  };
}

function safeSecretMatch(provided: string | null, expected: string | undefined): boolean {
  const a = String(provided ?? '');
  const b = String(expected ?? '').trim();
  if (!a || !b || b.length < 16) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function createJobId(): string {
  return `bj-${Date.now().toString(36)}-${randomBytes(5).toString('hex')}`;
}

function requestIp(req: Request): string {
  const forwarded = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for') ?? '';
  return forwarded.split(',')[0]?.trim() || 'admin-local';
}

async function readJsonBody(
  req: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: 'body_too_large' };
  }
  if (!text.trim()) return { ok: true, body: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'bad_request' };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: 'bad_request' };
  }
}

async function readIndex(store: BillingJobsStore): Promise<JobsIndex> {
  const raw = await store.get<Partial<JobsIndex>>(BILLING_JOBS_CONFIG.indexKey);
  return {
    ids: Array.isArray(raw?.ids) ? raw.ids.filter((id): id is string => typeof id === 'string') : [],
    byClientRequestId:
      raw?.byClientRequestId && typeof raw.byClientRequestId === 'object'
        ? { ...(raw.byClientRequestId as Record<string, string>) }
        : {},
  };
}

async function readJob(store: BillingJobsStore, id: string): Promise<BillingJob | null> {
  return store.get<BillingJob>(`${BILLING_JOBS_CONFIG.jobKeyPrefix}${id}`);
}

async function writeJob(store: BillingJobsStore, job: BillingJob): Promise<void> {
  await store.set(`${BILLING_JOBS_CONFIG.jobKeyPrefix}${job.id}`, job);
}

const VALID_RESULT_STATUSES = new Set<BillingJobStatus>(['in_progress', 'done', 'needs_person', 'failed']);
const VALID_LIST_STATUSES = new Set<BillingJobStatus>(BILLING_JOBS_CONFIG.statuses ?? [
  'draft', 'approved', 'queued', 'in_progress', 'done', 'needs_person', 'failed', 'cancelled',
]);

export interface BillingJobsHandlerOptions {
  env: NodeJS.ProcessEnv;
  store: { get(key: string): Promise<unknown>; set?: (key: string, val: unknown) => Promise<void> };
  jobsStore?: BillingJobsStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export function createBillingJobsHandler({
  env,
  store,
  jobsStore: providedJobsStore,
  fetchImpl = fetch,
  now = Date.now,
}: BillingJobsHandlerOptions) {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number, error = 'admin_request_failed') => json(status, { error });

  if (!adminAppEnabled(env)) return async () => denied(404);

  const cfg = loadSecureConfig(env);
  const jobsStore = providedJobsStore ?? createMemoryBillingJobsStore();
  const lockout = createLockout(
    {
      get: (key: string) => store.get(key),
      set: async (key: string, val: unknown) => {
        if (store.set) await store.set(key, val);
      },
    },
    cfg.secret,
    { now },
  );

  async function authorizeAdmin(req: Request, time: number): Promise<
    | { ok: true; identity: { key: string; title: string; first: string }; pins: Record<string, string> }
    | { ok: false; response: Response }
  > {
    const verify = (token: string | null) =>
      verifySession(token, cfg.secret, { now: time, gymId: cfg.gymId, tz: cfg.timezone });
    const device = verify(/^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? null);
    if (device?.r !== 'device') return { ok: false, response: denied(401) };
    const coach = verify(req.headers.get('x-coach-token'));
    if (!coach || !['coach', 'admin'].includes(coach.r)) return { ok: false, response: denied(403) };

    const settings = await store.get(COACH_PINS_KEY);
    const guard = coachSessionGuard(
      cfg,
      { get: async (key: string) => (key === COACH_PINS_KEY ? settings : store.get(key)) },
      parsePinHash,
    );
    const coachRevocation = await guard.revocation(coach);
    if (coachRevocation) {
      return {
        ok: false,
        response: coachRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403),
      };
    }
    const personal = verify(req.headers.get('x-reviewer-token'));
    const personalRevocation = personal?.r === 'reviewer' ? await guard.revocation(personal) : null;
    if (personalRevocation) {
      return {
        ok: false,
        response: personalRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403),
      };
    }
    const { list, pins } = await guard.effective();
    const eligible = list.filter(
      (entry: { key: string; title: string; first?: string; mustChange?: boolean }) =>
        canOpenAdmin(entry, env) && !entry.mustChange && pins[entry.key] && (!coach.s || coach.s === entry.key),
    );
    if (coach.s && !eligible.length) return { ok: false, response: denied(403) };
    const identity =
      personal?.r === 'reviewer'
        ? eligible.find((entry: { key: string }) => entry.key === personal.s)
        : undefined;
    if (!identity) return { ok: false, response: denied(403) };
    return {
      ok: true,
      identity: { key: identity.key, title: identity.title, first: identity.first || identity.key },
      pins,
    };
  }

  async function verifyFreshPersonalPin(
    req: Request,
    identity: { key: string },
    pins: Record<string, string>,
    pinRaw: unknown,
  ): Promise<{ ok: true } | { ok: false; response: Response }> {
    const pin = typeof pinRaw === 'string' ? pinRaw.trim() : '';
    const lid = lockId(requestIp(req), req.headers.get('x-mima-device') || '');
    if ((await lockout.locked(lid)) || (await lockout.accountWait(identity.key))) {
      return { ok: false, response: json(429, { error: 'locked_out', message: 'Too many PIN attempts. Try again shortly.' }) };
    }

    const hash = pins[identity.key];
    if (!isDigitPin(pin) || !hash || !verifyPin(pin, hash)) {
      await Promise.all([lockout.fail(lid), lockout.accountFail(identity.key)]);
      if ((await lockout.locked(lid)) || (await lockout.accountWait(identity.key))) {
        return { ok: false, response: json(429, { error: 'locked_out', message: 'Too many PIN attempts. Try again shortly.' }) };
      }
      return { ok: false, response: json(401, { error: 'invalid_pin', message: 'Enter your personal 4-digit PIN.' }) };
    }
    await Promise.all([lockout.success(lid), lockout.accountSuccess(identity.key)]);
    return { ok: true };
  }

  function hasValidBotSecret(req: Request): boolean {
    return safeSecretMatch(req.headers.get('x-billing-bot-secret'), env.MIMA_BILLING_BOT_SECRET);
  }

  async function sendWebhookNudge(jobId: string): Promise<{ sent: boolean; note: string }> {
    const webhookUrl = String(env.MIMA_BILLING_WEBHOOK_URL ?? '').trim();
    if (!webhookUrl) {
      return { sent: false, note: 'Webhook URL not configured; job waits for fallback cron pull.' };
    }
    try {
      const parsed = new URL(webhookUrl);
      if (parsed.protocol !== 'https:' && !cfg.allowHttp) {
        return { sent: false, note: 'Webhook URL rejected (HTTPS required).' };
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const webhookKey = String(env.MIMA_BILLING_WEBHOOK_KEY ?? '').trim();
      if (webhookKey) headers['X-Billing-Webhook-Key'] = webhookKey;
      // Strict PII-free nudge body: ONLY { jobId }, zero names, emails, phones, card data, or amounts.
      const res = await fetchImpl(parsed.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({ jobId }),
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok
        ? { sent: true, note: 'Webhook nudge sent ({ jobId } only).' }
        : { sent: false, note: `Webhook nudge returned HTTP ${res.status}; fallback cron will pick up job.` };
    } catch {
      return { sent: false, note: 'Webhook nudge could not be delivered; fallback cron will pick up job.' };
    }
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (!url.pathname.startsWith(BASE_PREFIX)) return denied(404);
    const sub = url.pathname.slice(BASE_PREFIX.length);
    const time = now();
    const isoNow = new Date(time).toISOString();

    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') {
      return denied(403);
    }
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) {
      return denied(403);
    }

    const enabled = billingJobsEnabled(env, cfg.profile);
    const mutationAllowed = isBillingJobsMutationAllowed(env, cfg);

    // 1. GET /admin-api/billing-jobs/status (Admin only, zero Airtable reads)
    if (sub === '/status') {
      if (req.method !== 'GET') return denied(405);
      if (url.search) return denied(400);
      const auth = await authorizeAdmin(req, time);
      if (!auth.ok) return auth.response;
      return json(200, {
        enabled,
        writable: mutationAllowed,
        dryRun: true,
        profile: cfg.profile,
        webhookConfigured: Boolean(String(env.MIMA_BILLING_WEBHOOK_URL ?? '').trim()),
      });
    }

    if (!enabled) return denied(404, 'route');

    // 2. GET /admin-api/billing-jobs/queue (Bot secret ONLY — fallback cron pull)
    if (sub === '/queue') {
      if (req.method !== 'GET') return denied(405);
      if (url.search) return denied(400);
      if (!hasValidBotSecret(req)) return denied(401, 'bot_unauthorized');
      const index = await readIndex(jobsStore);
      const jobs: BillingJob[] = [];
      for (const id of index.ids) {
        const job = await readJob(jobsStore, id);
        if (job && job.status === 'queued') jobs.push(job);
      }
      return json(200, { jobs });
    }

    // 3. GET /admin-api/billing-jobs (Admin list, optional ?status=...)
    if (sub === '' || sub === '/') {
      if (req.method !== 'GET') return denied(405);
      const statusParam = url.searchParams.get('status');
      for (const key of url.searchParams.keys()) {
        if (key !== 'status') return denied(400);
      }
      if (statusParam && !VALID_LIST_STATUSES.has(statusParam as BillingJobStatus)) {
        return denied(400, 'invalid_status');
      }
      const auth = await authorizeAdmin(req, time);
      if (!auth.ok) return auth.response;
      const index = await readIndex(jobsStore);
      const jobs: BillingJob[] = [];
      for (const id of index.ids) {
        const job = await readJob(jobsStore, id);
        if (!job) continue;
        if (statusParam && job.status !== statusParam) continue;
        jobs.push(job);
      }
      return json(200, { jobs, dryRun: true, writable: mutationAllowed });
    }

    // 4. POST /admin-api/billing-jobs/draft (Admin only; TEST base only; idempotent on clientRequestId)
    if (sub === '/draft') {
      if (req.method !== 'POST') return denied(405);
      if (url.search) return denied(400);
      const auth = await authorizeAdmin(req, time);
      if (!auth.ok) return auth.response;
      if (!mutationAllowed) {
        return json(403, { error: 'production_write_refused', message: 'Billing jobs are disabled for the production base.' });
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json(parsed.status, { error: parsed.error });
      const validated = validateBillingJobDraftInput(parsed.body);
      if (!validated.ok) {
        return json(400, { error: validated.error, message: validated.message, ...(validated.details ?? {}) });
      }

      const index = await readIndex(jobsStore);
      const existingId = index.byClientRequestId[validated.clientRequestId];
      if (existingId) {
        const existing = await readJob(jobsStore, existingId);
        if (existing) {
          return json(200, { job: existing, duplicate: true });
        }
      }

      const id = createJobId();
      const job: BillingJob = {
        id,
        clientRequestId: validated.clientRequestId,
        type: validated.payload.type,
        membershipId: validated.payload.membershipId,
        payload: validated.payload,
        reviewSummary: buildJobReviewSummary(validated.payload),
        money: isMoneyJob(validated.payload),
        test: true,
        dryRun: true,
        status: 'draft',
        attempts: 0,
        requestedBy: { key: auth.identity.key, first: auth.identity.first },
        requestedAt: isoNow,
        approvedBy: null,
        approvedAt: null,
        confirmedPhrase: null,
        updatedAt: isoNow,
        botLog: [
          {
            at: isoNow,
            actor: auth.identity.first,
            action: 'draft_saved',
            note: 'Saved as draft (TEST dry run).',
          },
        ],
        result: null,
      };

      await writeJob(jobsStore, job);
      const nextIds = [id, ...index.ids.filter((x) => x !== id)].slice(0, MAX_INDEX_JOBS);
      index.ids = nextIds;
      index.byClientRequestId[validated.clientRequestId] = id;
      await jobsStore.set(BILLING_JOBS_CONFIG.indexKey, index);
      return json(201, { job, duplicate: false });
    }

    // 5. /:id or /:id/<action>
    const match = /^\/(bj-[a-z0-9-]{8,64})(?:\/(approve|cancel|retry|result))?$/.exec(sub);
    if (!match) return denied(404);
    const [, jobId, action] = match;
    if (!BILLING_JOB_ID_RE.test(jobId)) return denied(404);
    if (url.search) return denied(400);

    // 5a. GET /admin-api/billing-jobs/:id (Admin OR Bot secret)
    if (!action) {
      if (req.method !== 'GET') return denied(405);
      const botAuth = req.headers.has('x-billing-bot-secret');
      if (botAuth) {
        if (!hasValidBotSecret(req)) return denied(401, 'bot_unauthorized');
      } else {
        const auth = await authorizeAdmin(req, time);
        if (!auth.ok) return auth.response;
      }
      const job = await readJob(jobsStore, jobId);
      if (!job) return denied(404, 'job_not_found');
      return json(200, { job });
    }

    // 5b. POST /admin-api/billing-jobs/:id/result (Bot secret ONLY)
    if (action === 'result') {
      if (req.method !== 'POST') return denied(405);
      if (!hasValidBotSecret(req)) return denied(401, 'bot_unauthorized');
      if (!mutationAllowed) {
        return json(403, { error: 'production_write_refused' });
      }
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json(parsed.status, { error: parsed.error });
      const job = await readJob(jobsStore, jobId);
      if (!job) return denied(404, 'job_not_found');
      if (job.status === 'draft' || job.status === 'cancelled') {
        return json(409, { error: 'job_not_runnable', message: `Cannot post a result for a ${job.status} job.` });
      }

      const rawStatus = parsed.body.status;
      if (typeof rawStatus !== 'string' || !VALID_RESULT_STATUSES.has(rawStatus as BillingJobStatus)) {
        return json(400, { error: 'invalid_result_status' });
      }
      let nextStatus = rawStatus as BillingJobStatus;
      let attempts = job.attempts;
      if (nextStatus === 'failed') {
        attempts += 1;
        if (attempts >= BILLING_JOBS_CONFIG.maxAttempts) {
          nextStatus = 'needs_person';
        }
      } else if (nextStatus === 'in_progress' && attempts === 0) {
        attempts = 1;
      }

      const screenshotRaw = typeof parsed.body.screenshotUrl === 'string' ? parsed.body.screenshotUrl.trim() : '';
      let screenshotUrl: string | null = null;
      if (screenshotRaw) {
        try {
          const parsedShot = new URL(screenshotRaw);
          if (parsedShot.protocol !== 'https:') return json(400, { error: 'invalid_screenshot_url' });
          screenshotUrl = parsedShot.toString();
        } catch {
          return json(400, { error: 'invalid_screenshot_url' });
        }
      }

      const notes = typeof parsed.body.notes === 'string' ? parsed.body.notes.trim().slice(0, 1000) : null;
      const dryRunSummary = typeof parsed.body.dryRunSummary === 'string' ? parsed.body.dryRunSummary.trim().slice(0, 1000) : null;
      const sparkMembershipId = typeof parsed.body.sparkMembershipId === 'string' ? parsed.body.sparkMembershipId.trim().slice(0, 80) || null : null;
      const sparkContactId = typeof parsed.body.sparkContactId === 'string' ? parsed.body.sparkContactId.trim().slice(0, 80) || null : null;
      const cardLinkSentAt = typeof parsed.body.cardLinkSentAt === 'string' ? parsed.body.cardLinkSentAt.trim().slice(0, 64) || null : null;

      job.status = nextStatus;
      job.attempts = attempts;
      job.updatedAt = isoNow;
      job.result = {
        sparkMembershipId: sparkMembershipId ?? job.result?.sparkMembershipId ?? null,
        sparkContactId: sparkContactId ?? job.result?.sparkContactId ?? null,
        cardLinkSentAt: cardLinkSentAt ?? job.result?.cardLinkSentAt ?? null,
        notes: notes ?? job.result?.notes ?? null,
        screenshotUrl: screenshotUrl ?? job.result?.screenshotUrl ?? null,
        dryRunSummary: dryRunSummary ?? job.result?.dryRunSummary ?? null,
        updatedAt: isoNow,
      };
      job.botLog.push({
        at: isoNow,
        actor: 'Spark Bot',
        action: `bot_${nextStatus}`,
        note: notes || dryRunSummary || `Status updated to ${BILLING_JOBS_CONFIG.statusLabels[nextStatus]}.`,
      });
      await writeJob(jobsStore, job);
      return json(200, { job });
    }

    // 5c. Admin mutation actions: approve, cancel, retry (Gabe/Renee + fresh personal PIN + TEST base only)
    if (req.method !== 'POST') return denied(405);
    const auth = await authorizeAdmin(req, time);
    if (!auth.ok) return auth.response;
    if (!mutationAllowed) {
      return json(403, { error: 'production_write_refused', message: 'Billing jobs are disabled for the production base.' });
    }
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return json(parsed.status, { error: parsed.error });
    const pinCheck = await verifyFreshPersonalPin(req, auth.identity, auth.pins, parsed.body.pin);
    if (!pinCheck.ok) return pinCheck.response;

    const job = await readJob(jobsStore, jobId);
    if (!job) return denied(404, 'job_not_found');

    if (action === 'approve') {
      if (job.status !== 'draft') {
        return json(409, { error: 'not_a_draft', message: `Only draft jobs can be approved (current status: ${job.status}).` });
      }
      if (job.payload.downPaymentCents > 0) {
        return json(403, {
          error: 'down_payment_disabled',
          message: 'Down payments today are off by default and require separate approval.',
        });
      }
      const expected = requiredConfirmPhrase(job.payload);
      const typed = typeof parsed.body.confirmPhrase === 'string' ? parsed.body.confirmPhrase : '';
      if (!matchesConfirmPhrase(typed, expected)) {
        return json(400, {
          error: 'confirm_phrase_mismatch',
          expected,
          message: `Type "${expected}" to confirm this Spark job.`,
        });
      }

      job.status = 'queued';
      job.approvedBy = { key: auth.identity.key, first: auth.identity.first };
      job.approvedAt = isoNow;
      job.confirmedPhrase = expected;
      job.updatedAt = isoNow;
      job.botLog.push({
        at: isoNow,
        actor: auth.identity.first,
        action: 'approved_and_queued',
        note: `Approved (${expected}) and queued as TEST dry run.`,
      });

      const nudge = await sendWebhookNudge(job.id);
      job.botLog.push({
        at: isoNow,
        actor: 'Server',
        action: nudge.sent ? 'webhook_nudged' : 'webhook_skipped',
        note: nudge.note,
      });

      await writeJob(jobsStore, job);
      return json(200, { job, webhookNudged: nudge.sent });
    }

    if (action === 'cancel') {
      if (job.status === 'done' || job.status === 'cancelled') {
        return json(409, { error: 'cannot_cancel', message: `Cannot cancel a job that is already ${job.status}.` });
      }
      job.status = 'cancelled';
      job.updatedAt = isoNow;
      job.botLog.push({
        at: isoNow,
        actor: auth.identity.first,
        action: 'cancelled',
        note: 'Cancelled in Admin (record kept for audit trail).',
      });
      await writeJob(jobsStore, job);
      return json(200, { job });
    }

    if (action === 'retry') {
      if (job.status !== 'failed' && job.status !== 'needs_person') {
        return json(409, { error: 'cannot_retry', message: `Only failed or needs-a-person jobs can be retried.` });
      }
      if (job.attempts >= BILLING_JOBS_CONFIG.maxAttempts) {
        return json(409, {
          error: 'max_attempts_reached',
          message: `Retry limit (${BILLING_JOBS_CONFIG.maxAttempts}) reached. Handle this membership in Spark directly.`,
        });
      }
      job.status = 'queued';
      job.updatedAt = isoNow;
      job.botLog.push({
        at: isoNow,
        actor: auth.identity.first,
        action: 'retried',
        note: `Re-queued (attempt ${job.attempts + 1} of ${BILLING_JOBS_CONFIG.maxAttempts}).`,
      });
      const nudge = await sendWebhookNudge(job.id);
      job.botLog.push({
        at: isoNow,
        actor: 'Server',
        action: nudge.sent ? 'webhook_nudged' : 'webhook_skipped',
        note: nudge.note,
      });
      await writeJob(jobsStore, job);
      return json(200, { job, webhookNudged: nudge.sent });
    }

    return denied(404);
  };
}
