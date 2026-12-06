/** @vitest-environment node */
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { randomInt } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  billingJobsEnabled,
  createBillingJobsHandler,
  createMemoryBillingJobsStore,
  isBillingJobsMutationAllowed,
} from '../netlify/admin/billingJobs';
import { codeMimaNames } from '../netlify/admin/featureFlagsView';
// @ts-expect-error existing server module is plain JavaScript
import { hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
import serverSource from '../netlify/admin/billingJobs.ts?raw';
import domainSource from '../src/shared/billingJobs.ts?raw';
import uiSource from '../src/admin/BillingJobs.tsx?raw';
import apiSource from '../src/admin/billingJobsApi.ts?raw';

const NOW = Date.parse('2026-11-27T20:00:00Z');
const ephemeralPin = () => String(randomInt(1000, 9999));

const RENEE_PIN = ephemeralPin();
const GABE_PIN = ephemeralPin();
const COACH_PIN = ephemeralPin();
const BOT_SECRET = 'synthetic-spark-bot-secret-value-0001';
const WEBHOOK_KEY = 'synthetic-webhook-key-value-0001';

function buildEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    MIMA_ADMIN_APP: '1',
    AIRTABLE_PROFILE: 'test',
    AIRTABLE_BASE_ID: PROFILES.test.baseId,
    SESSION_SECRET: 'fixture'.repeat(8),
    AIRTABLE_PAT: 'patFAKEfixture.fake',
    MIMA_STUDIO_PIN_HASH: hashPin(COACH_PIN),
    MIMA_COACH_PIN_HASH: hashPin(COACH_PIN),
    MIMA_REVIEWERS: 'gabe:Head Coach:Example Gabe,renee:Office:Example Renee,milo:Coach:Example Milo',
    MIMA_ADMIN_PEOPLE: 'gabe,renee',
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(GABE_PIN),
    MIMA_REVIEWER_RENEE_PIN_HASH: hashPin(RENEE_PIN),
    MIMA_REVIEWER_MILO_PIN_HASH: hashPin(COACH_PIN),
    MIMA_BILLING_BOT_SECRET: BOT_SECRET,
    ...overrides,
  };
}

function makeSetup(opts: {
  envOverrides?: NodeJS.ProcessEnv;
  actor?: 'renee' | 'gabe' | 'milo';
  fetchImpl?: typeof fetch;
} = {}) {
  const env = buildEnv(opts.envOverrides);
  const cfg = loadSecureConfig(env);
  const store = memoryStore();
  const jobsStore = createMemoryBillingJobsStore();
  const fetchImpl = opts.fetchImpl ?? vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  const handler = createBillingJobsHandler({ env, store, jobsStore, fetchImpl, now: () => NOW });

  const actor = opts.actor ?? 'renee';
  const sign = (role: string, sub?: string) =>
    signSession({ role, sub, gymId: cfg.gymId, now: NOW, tz: cfg.timezone }, cfg.secret).token;
  const deviceToken = sign('device');
  const coachToken = sign('coach', actor);
  const personalToken = sign('reviewer', actor);

  const adminHeaders = (extra: Record<string, string> = {}) => ({
    Authorization: `Bearer ${deviceToken}`,
    'X-Coach-Token': coachToken,
    'X-Reviewer-Token': personalToken,
    'X-Mima-Device': 'dev-fixture-1',
    ...extra,
  });

  const call = (path: string, init: RequestInit = {}) =>
    handler(new Request(`https://test.example.invalid/admin-api/billing-jobs${path}`, init));

  return { env, cfg, store, jobsStore, fetchImpl, handler, adminHeaders, call };
}

const sampleDraft = (clientRequestId = 'bjreq_test_0001', overrides: Record<string, unknown> = {}) => ({
  clientRequestId,
  type: 'create_membership',
  membershipId: null,
  studentIds: ['recDemoSEATCbMNds'],
  studentNames: ['Example Student'],
  enrollmentIds: ['recDemoLCVepbUxbz'],
  enrollmentLabels: ['Big Kids 2x'],
  planName: 'Big Kids 2x',
  payerName: 'Example Guardian',
  monthlyRateCents: 14200,
  listRateCents: 17800,
  siblingDiscount: true,
  scholarshipPercent: 0,
  startDate: '2026-12-01',
  billDay: 28,
  sparkLabel: 'Big Kids 2x',
  sparkNotes: 'Example synthetic notes',
  sendCardLink: true,
  autocharge: false,
  isPastDue: false,
  pastDueCents: null,
  downPaymentCents: 0,
  ...overrides,
});

describe('MIMA_BILLING_JOBS flag & production safety', () => {
  it('defaults ON in TEST, OFF in LIVE, respects overrides, and is registered in featureFlagsView', () => {
    expect(billingJobsEnabled({}, 'test')).toBe(true);
    expect(billingJobsEnabled({}, 'production')).toBe(false);
    expect(billingJobsEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(billingJobsEnabled({ MIMA_BILLING_JOBS: '0' }, 'test')).toBe(false);
    expect(billingJobsEnabled({ MIMA_BILLING_JOBS: '1' }, 'production')).toBe(true);

    // Production profile / production Airtable base / retired TEST base ALWAYS refuse mutations
    expect(isBillingJobsMutationAllowed({}, { profile: 'test', baseId: 'appDemoQQnVtsJJwI' })).toBe(true);
    expect(isBillingJobsMutationAllowed({ MIMA_BILLING_JOBS: '1' }, { profile: 'production', baseId: 'appDemohSDeqkOvhL' })).toBe(false);
    expect(isBillingJobsMutationAllowed({ MIMA_BILLING_JOBS: '1' }, { profile: 'test', baseId: 'appDemohSDeqkOvhL' })).toBe(false);
    expect(isBillingJobsMutationAllowed({ MIMA_BILLING_JOBS: '1' }, { profile: 'test', baseId: 'appDemoXfbXttQwuX' })).toBe(false);

    expect(codeMimaNames).toContain('MIMA_BILLING_JOBS');
    expect(codeMimaNames).toContain('MIMA_BILLING_BOT_SECRET');
    expect(codeMimaNames).toContain('MIMA_BILLING_WEBHOOK_URL');
    expect(codeMimaNames).toContain('MIMA_BILLING_WEBHOOK_KEY');
  });

  it('returns enabled=false on status and 404 on routes when flag is OFF', async () => {
    const s = makeSetup({ envOverrides: { MIMA_BILLING_JOBS: '0' } });
    const statusRes = await s.call('/status', { headers: s.adminHeaders() });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({ enabled: false, writable: false });

    const listRes = await s.call('', { headers: s.adminHeaders() });
    expect(listRes.status).toBe(404);
  });

  it('refuses non-Gabe/Renee coaches and refuses production writes even if flag is forced ON', async () => {
    const coachSetup = makeSetup({ actor: 'milo' });
    expect((await coachSetup.call('/status', { headers: coachSetup.adminHeaders() })).status).toBe(403);
    expect((await coachSetup.call('/draft', { method: 'POST', headers: coachSetup.adminHeaders(), body: JSON.stringify(sampleDraft()) })).status).toBe(403);

    const liveSetup = makeSetup({
      envOverrides: {
        AIRTABLE_PROFILE: 'production',
        AIRTABLE_BASE_ID: LIVE_BASE_ID,
        MIMA_BILLING_JOBS: '1',
      },
    });
    const res = await liveSetup.call('/draft', {
      method: 'POST',
      headers: liveSetup.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft()),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'production_write_refused' });
  });
});

describe('Billing Jobs workflow, PIN approval, idempotency, PII-free webhook, and bot endpoints', () => {
  it('enforces 20-char Spark label cap, idempotent clientRequestId, and TEST dry-run flags', async () => {
    const s = makeSetup();

    // Label > 20 characters refused with suggested overflow
    const badRes = await s.call('/draft', {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft('bjreq_long_1', { sparkLabel: 'Big Kids Twice Weekly Super Long Label' })),
    });
    expect(badRes.status).toBe(400);
    const badBody = await badRes.json();
    expect(badBody.error).toBe('label_too_long');
    expect(badBody.trimmedLabel.length).toBeLessThanOrEqual(20);
    expect(badBody.mergedNotes).toContain('Big Kids Twice Weekly Super Long Label');

    // Valid draft creates 1 job marked test=true, dryRun=true
    const first = await s.call('/draft', {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft('bjreq_idem_1')),
    });
    expect(first.status).toBe(201);
    const firstBody = await first.json();
    expect(firstBody.duplicate).toBe(false);
    expect(firstBody.job).toMatchObject({ status: 'draft', test: true, dryRun: true, attempts: 0 });

    // Duplicate clientRequestId returns the exact same job without creating a second one
    const second = await s.call('/draft', {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft('bjreq_idem_1')),
    });
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.duplicate).toBe(true);
    expect(secondBody.job.id).toBe(firstBody.job.id);

    const listRes = await s.call('', { headers: s.adminHeaders() });
    expect((await listRes.json()).jobs).toHaveLength(1);
  });

  it('requires fresh personal PIN and exact typed confirm phrase to approve, blocks down payments, and sends PII-free webhook nudge', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const s = makeSetup({
      envOverrides: {
        MIMA_BILLING_WEBHOOK_URL: 'https://billing.example.invalid/spark-nudge',
        MIMA_BILLING_WEBHOOK_KEY: WEBHOOK_KEY,
      },
      fetchImpl: fetchMock,
    });

    // Draft a money job (change_rate)
    const draftRes = await s.call('/draft', {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft('bjreq_money_1', { type: 'change_rate', monthlyRateCents: 14200 })),
    });
    const { job } = await draftRes.json();
    expect(job.money).toBe(true);
    expect(job.status).toBe('draft');

    // Wrong PIN refused
    const wrongPin = await s.call(`/${job.id}/approve`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: '0000', confirmPhrase: 'OK $142' }),
    });
    expect(wrongPin.status).toBe(401);

    // Wrong confirm phrase refused even with valid PIN
    const wrongPhrase = await s.call(`/${job.id}/approve`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: RENEE_PIN, confirmPhrase: 'OK $100' }),
    });
    expect(wrongPhrase.status).toBe(400);
    expect((await wrongPhrase.json()).error).toBe('confirm_phrase_mismatch');

    // Valid PIN + exact confirm phrase queues job and sends PII-free { jobId } webhook
    const approved = await s.call(`/${job.id}/approve`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: RENEE_PIN, confirmPhrase: 'OK $142' }),
    });
    expect(approved.status).toBe(200);
    const approvedBody = await approved.json();
    expect(approvedBody.job.status).toBe('queued');
    expect(approvedBody.webhookNudged).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://billing.example.invalid/spark-nudge');
    // Exactly { jobId } and nothing else: no amount, no names. (Not a substring check on the raw body: the random job id
    // bj-<base36 time>-<hex> can contain "142" by chance.)
    const sentBody = JSON.parse(String(calledInit.body));
    expect(sentBody).toStrictEqual({ jobId: job.id });
    expect(Object.keys(sentBody)).toEqual(['jobId']);
    expect(typeof sentBody.jobId).toBe('string');
    expect(sentBody.jobId).toMatch(/^bj-[a-z0-9]+-[0-9a-f]+$/); // only the id: no amount, name or other data hidden in it

    // Down payment job cannot be approved
    const downRes = await s.call('/draft', {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft('bjreq_down_1', { downPaymentCents: 5000 })),
    });
    const downJob = (await downRes.json()).job;
    const downApprove = await s.call(`/${downJob.id}/approve`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: RENEE_PIN, confirmPhrase: 'OK $142' }),
    });
    expect(downApprove.status).toBe(403);
    expect((await downApprove.json()).error).toBe('down_payment_disabled');
  });

  it('protects bot endpoints with X-Billing-Bot-Secret, caps retries at 3 -> needs_person, and never deletes on cancel', async () => {
    const s = makeSetup();
    const draftRes = await s.call('/draft', {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(sampleDraft('bjreq_bot_1')),
    });
    const { job } = await draftRes.json();
    await s.call(`/${job.id}/approve`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: RENEE_PIN, confirmPhrase: 'OK $142' }),
    });

    // Missing or wrong bot secret rejected
    expect((await s.call('/queue')).status).toBe(401);
    expect((await s.call('/queue', { headers: { 'X-Billing-Bot-Secret': 'wrong-secret-0000000000' } })).status).toBe(401);
    expect((await s.call(`/${job.id}/result`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    })).status).toBe(401);

    // Valid bot secret pulls queued job
    const queueRes = await s.call('/queue', { headers: { 'X-Billing-Bot-Secret': BOT_SECRET } });
    expect(queueRes.status).toBe(200);
    expect((await queueRes.json()).jobs.map((j: { id: string }) => j.id)).toEqual([job.id]);

    // 3 failures automatically escalate to needs_person
    for (let i = 1; i <= 3; i++) {
      const failRes = await s.call(`/${job.id}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Billing-Bot-Secret': BOT_SECRET },
        body: JSON.stringify({ status: 'failed', notes: `Attempt ${i} timed out` }),
      });
      expect(failRes.status).toBe(200);
      const updated = (await failRes.json()).job;
      expect(updated.attempts).toBe(i);
      expect(updated.status).toBe(i < 3 ? 'failed' : 'needs_person');
    }

    // Retry refused once max attempts (3) reached
    const retryRes = await s.call(`/${job.id}/retry`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: RENEE_PIN }),
    });
    expect(retryRes.status).toBe(409);
    expect((await retryRes.json()).error).toBe('max_attempts_reached');

    // Cancel keeps the job for audit trail (never deletes)
    const cancelRes = await s.call(`/${job.id}/cancel`, {
      method: 'POST',
      headers: s.adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin: RENEE_PIN }),
    });
    expect(cancelRes.status).toBe(200);
    expect((await cancelRes.json()).job.status).toBe('cancelled');

    const getRes = await s.call(`/${job.id}`, { headers: s.adminHeaders() });
    expect(getRes.status).toBe(200);
    expect((await getRes.json()).job.status).toBe('cancelled');
  });

  it('has zero SMS/email transport and zero Airtable write or delete calls in source', () => {
    for (const src of [serverSource, domainSource, uiSource, apiSource]) {
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly).not.toMatch(/api\.airtable\.com/);
      expect(codeOnly).not.toMatch(/sendSms|twilio|openphone|quo/i);
      expect(codeOnly).not.toMatch(/method:\s*['"]DELETE['"]/);
    }
  });
});
