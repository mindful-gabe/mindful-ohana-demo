// P5 Admin Enrollment Actions route: reuses the P2 enrollment write engine under /admin-api/enrollment-actions/*.
// Writes are allowed ONLY when MIMA_ADMIN_ENROLL_ACTIONS is on AND MIMA_ENROLL_WRITES is on AND the base is the pinned TEST base.
// Production base is always refused. Records are NEVER deleted. PINs and family details are never logged.

// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, createLockout, hstTodayString, loadSecureConfig, parsePinHash, verifyPin, verifySession } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, coachSessionGuard, confirmAdmin, isDigitPin } from '../../server/coachPins.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { effectivePins } from '../../server/adminPins.mjs';
import { canOpenAdmin } from '../../server/adminAccess.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { createRateLimiter, createAirtableClient } from '../../server/airtable.mjs';
import { flagDefaultsOn, flagOn } from '../../server/flagDefaults.mjs';
import { ENROLL_FIELDS, ENROLL_STATUS, countsEnrollmentSpot, enrollmentWriteScope, validEnrollmentDate } from '../../server/enrollmentRules.mjs';
import { createEnrollmentWriteRoutes, type EnrollmentDataAdapter, type EnrollmentStore } from '../../server/enrollmentWrites.mjs';

const BASE_PREFIX = '/admin-api/enrollment-actions';
const ENGINE_ACTION_RE = /^\/(add|undo|log|rec[A-Za-z0-9]{14}\/(?:remove|status|pause|enroll|trial-outcome))$/;
const MOVE_ACTION_RE = /^\/(rec[A-Za-z0-9]{14})\/move$/;
const REC_ID_RE = /^rec[A-Za-z0-9]{14}$/;
const MOVE_REQUEST_ID_RE = /^[A-Za-z0-9_-]{6,58}$/;
const MAX_BODY_BYTES = 4096;

const adminAppEnabled = (env: NodeJS.ProcessEnv) => flagOn(env, 'MIMA_ADMIN_APP', false);

/**
 * UI & Admin-route flag MIMA_ADMIN_ENROLL_ACTIONS.
 * ON by default in TEST (respecting MIMA_FLAG_DEFAULTS=0), OFF by default in LIVE/production.
 */
export function adminEnrollActionsEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_ENROLL_ACTIONS ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

/**
 * Effective write availability: requires BOTH the Admin UI flag AND the engine's TEST-base-only scope
 * (MIMA_ENROLL_WRITES on AND profile === 'test' AND pinned TEST baseId). Production is always false.
 */
export function enrollmentActionsAvailable(
  env: NodeJS.ProcessEnv,
  cfg: { enrollWrites: boolean; profile: string; baseId: string },
): boolean {
  return adminEnrollActionsEnabled(env, cfg.profile) && enrollmentWriteScope(cfg);
}

function dateOnWeekday(date: unknown, dayName: unknown): boolean {
  if (!validEnrollmentDate(date)) return false;
  const idx = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(String(dayName ?? '').trim().slice(0, 3).toLowerCase());
  return idx >= 0 && new Date(`${date}T00:00:00Z`).getUTCDay() === idx;
}

async function readJsonBody(req: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'body_too_large' };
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

function requestIp(req: Request): string {
  const forwarded = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for') ?? '';
  return forwarded.split(',')[0]?.trim() || 'admin-local';
}

export interface EnrollmentActionsHandlerOptions {
  env: NodeJS.ProcessEnv;
  store: EnrollmentStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  adapter?: EnrollmentDataAdapter;
  onMutated?: () => void;
}

export function createEnrollmentActionsHandler({
  env,
  store,
  fetchImpl = fetch,
  now = Date.now,
  adapter: providedAdapter,
  onMutated,
}: EnrollmentActionsHandlerOptions) {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });

  if (!adminAppEnabled(env)) return async () => denied(404);

  const cfg = loadSecureConfig(env);
  const limiter = createRateLimiter(cfg.rps);
  const adapter: EnrollmentDataAdapter = providedAdapter ?? createAirtableClient(cfg, {
    fetchImpl: (url: URL | RequestInfo, init: RequestInit) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(8_000) }),
    limiter,
  });
  const lockout = createLockout(store, cfg.secret, { now });
  const today = () => hstTodayString(now(), cfg.timezone);

  const confirmPin = async (pin: string, actor: string): Promise<boolean> => {
    if (!isDigitPin(pin)) return false;
    const verdict = await confirmAdmin(cfg, { store, verifyPin, parsePinHash, effectivePins, canOpenAdmin }, pin, actor);
    return verdict === 'ok';
  };

  const engineRoute = createEnrollmentWriteRoutes(cfg, {
    adapter,
    store,
    now,
    today,
    confirmPin,
  });

  async function authorize(req: Request, time: number): Promise<
    | { ok: true; identity: { key: string; title: string; first?: string } }
    | { ok: false; response: Response }
  > {
    const verify = (token: string | null) => verifySession(token, cfg.secret, { now: time, gymId: cfg.gymId, tz: cfg.timezone });
    const device = verify(/^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? null);
    if (device?.r !== 'device') return { ok: false, response: denied(401) };
    const coach = verify(req.headers.get('x-coach-token'));
    if (!coach || !['coach', 'admin'].includes(coach.r)) return { ok: false, response: denied(403) };

    const settings = await store.get(COACH_PINS_KEY);
    const guard = coachSessionGuard(cfg, { get: async (key: string) => (key === COACH_PINS_KEY ? settings : store.get(key)) }, parsePinHash);
    const coachRevocation = await guard.revocation(coach);
    if (coachRevocation) {
      return { ok: false, response: coachRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403) };
    }
    const personal = verify(req.headers.get('x-reviewer-token'));
    const personalRevocation = personal?.r === 'reviewer' ? await guard.revocation(personal) : null;
    if (personalRevocation) {
      return { ok: false, response: personalRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403) };
    }
    const { list, pins } = await guard.effective();
    const eligible = list.filter((entry: { key: string; title: string; mustChange?: boolean }) =>
      canOpenAdmin(entry, env) && !entry.mustChange && pins[entry.key] && (!coach.s || coach.s === entry.key));
    if (coach.s && !eligible.length) return { ok: false, response: denied(403) };
    const identity = personal?.r === 'reviewer'
      ? eligible.find((entry: { key: string }) => entry.key === personal.s)
      : undefined;
    if (!identity) return { ok: false, response: denied(403) };
    return { ok: true, identity };
  }

  async function handleMove(
    enrollmentId: string,
    body: Record<string, unknown>,
    actor: { r: 'admin'; s: string },
    ip: string,
  ): Promise<Response> {
    const allowedKeys = ['targetClassId', 'lastDay', 'firstDay', 'requestId', 'pin'];
    if (Object.keys(body).some((k) => !allowedKeys.includes(k))) return json(400, { error: 'bad_request' });
    if (typeof body.requestId !== 'string' || !MOVE_REQUEST_ID_RE.test(body.requestId)) return json(400, { error: 'bad_request' });
    if (typeof body.targetClassId !== 'string' || !REC_ID_RE.test(body.targetClassId)) return json(400, { error: 'bad_request' });
    if (typeof body.pin !== 'string' || !(await confirmPin(body.pin, actor.s))) {
      await lockout.fail(ip);
      await lockout.accountFail(actor.s);
      return json(403, { error: 'pin_confirm_required' });
    }

    const current = await adapter.getEnrollment(enrollmentId);
    if (!current) return json(404, { error: 'not_found' });
    const fields = current.fields ?? {};
    const classLinks = Array.isArray(fields[ENROLL_FIELDS.classLink]) ? fields[ENROLL_FIELDS.classLink] as string[] : [];
    const studentLinks = Array.isArray(fields[ENROLL_FIELDS.student]) ? fields[ENROLL_FIELDS.student] as string[] : [];
    const oldClassId = classLinks[0];
    const studentId = studentLinks[0];
    if (!oldClassId || classLinks.length !== 1) return json(409, { error: 'class_required' });
    if (!studentId || studentLinks.length !== 1) return json(409, { error: 'student_required' });
    if (body.targetClassId === oldClassId) return json(400, { error: 'same_class' });

    const currentStatus = fields[ENROLL_FIELDS.status];
    if (
      !countsEnrollmentSpot(currentStatus) &&
      ![ENROLL_STATUS.cancelling, ENROLL_STATUS.switching, ENROLL_STATUS.reducing, ENROLL_STATUS.released].includes(String(currentStatus ?? ''))
    ) {
      return json(409, { error: 'active_enrollment_required' });
    }

    const [oldClass, targetClass, studentOk] = await Promise.all([
      adapter.classRecord(oldClassId),
      adapter.classRecord(body.targetClassId),
      adapter.studentExists(studentId),
    ]);
    if (!oldClass) return json(409, { error: 'class_required' });
    if (!targetClass || !studentOk) return json(404, { error: 'not_found' });

    const currentFirstDay = typeof fields[ENROLL_FIELDS.firstDay] === 'string' ? fields[ENROLL_FIELDS.firstDay] as string : null;
    if (!dateOnWeekday(body.lastDay, oldClass.day) || (currentFirstDay && String(body.lastDay) < currentFirstDay)) {
      return json(400, { error: 'bad_last_day' });
    }
    if (!dateOnWeekday(body.firstDay, targetClass.day)) {
      return json(400, { error: 'class_weekday_required' });
    }

    const list = await adapter.listEnrollments();
    if (!list.complete) return json(503, { error: 'incomplete_enrollments' });
    const todayIso = today();
    const alreadyInTarget = list.records.some((r) => {
      const rf = r.fields ?? {};
      const st = rf[ENROLL_FIELDS.status];
      const ld = rf[ENROLL_FIELDS.lastDay];
      return Array.isArray(rf[ENROLL_FIELDS.student]) && (rf[ENROLL_FIELDS.student] as string[]).includes(studentId) &&
        Array.isArray(rf[ENROLL_FIELDS.classLink]) && (rf[ENROLL_FIELDS.classLink] as string[]).includes(body.targetClassId as string) &&
        ![ENROLL_STATUS.previous, ENROLL_STATUS.remove].includes(String(st ?? '')) &&
        (!ld || String(ld) >= todayIso);
    });
    if (alreadyInTarget) return json(409, { error: 'already_in_class' });

    const [fromStatus, fromOut] = await engineRoute({
      method: 'POST',
      path: `/api/enrollments/${enrollmentId}/status`,
      actor,
      body: {
        status: 'switching',
        lastDay: body.lastDay,
        requestId: `${body.requestId}_from`,
        pin: body.pin,
      },
    });
    if (fromStatus !== 200) return json(fromStatus, fromOut);

    const [toStatus, toOut] = await engineRoute({
      method: 'POST',
      path: '/api/enrollments/add',
      actor,
      body: {
        studentId,
        classId: body.targetClassId,
        kind: 'enrolled',
        firstDay: body.firstDay,
        requestId: `${body.requestId}_to`,
        pin: body.pin,
      },
    });
    if (toStatus !== 200) return json(toStatus, toOut);

    await lockout.success(ip);
    await lockout.accountSuccess(actor.s);
    onMutated?.();
    return json(200, {
      ok: true,
      entry: toOut.entry,
      fromEntry: fromOut.entry,
      fullness: toOut.fullness ?? null,
      fromFullness: fromOut.fullness ?? null,
    });
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') {
      return denied(403);
    }
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    if (!url.pathname.startsWith(`${BASE_PREFIX}/`)) return denied(404);

    const suffix = url.pathname.slice(BASE_PREFIX.length);
    const isStatus = suffix === '/status';
    const isMove = MOVE_ACTION_RE.exec(suffix);
    const isEngine = ENGINE_ACTION_RE.test(suffix);
    if (!isStatus && !isMove && !isEngine) return json(404, { error: 'route' });

    const isGetRoute = isStatus || suffix === '/log';
    if (isGetRoute && req.method !== 'GET') return json(405, { error: 'method' });
    if (!isGetRoute && req.method !== 'POST') return json(405, { error: 'method' });
    if (isStatus && url.search) return json(400, { error: 'bad_query' });
    if (!isGetRoute && url.search) return json(400, { error: 'bad_query' });

    const available = enrollmentActionsAvailable(env, cfg);
    if (!isStatus && !available) return json(404, { error: 'route' });

    try {
      const auth = await authorize(req, now());
      if (!auth.ok) return auth.response;

      if (isStatus) return json(200, { enabled: available });

      const actor: { r: 'admin'; s: string } = { r: 'admin', s: auth.identity.key };
      const ip = requestIp(req);

      if (req.method === 'POST') {
        if ((await lockout.locked(ip)) || (await lockout.accountWait(actor.s))) {
          return json(429, { error: 'locked_out' });
        }
        const parsed = await readJsonBody(req);
        if (!parsed.ok) return json(parsed.status, { error: parsed.error });
        if (isMove) return await handleMove(isMove[1], parsed.body, actor, ip);
        const [status, out] = await engineRoute({
          method: 'POST',
          path: `/api/enrollments${suffix}`,
          actor,
          body: parsed.body,
          query: url.searchParams,
        });
        if (out.error === 'pin_confirm_required') {
          await lockout.fail(ip);
          await lockout.accountFail(actor.s);
        } else if (status === 200) {
          await lockout.success(ip);
          await lockout.accountSuccess(actor.s);
          onMutated?.();
        }
        return json(status, out);
      }

      const [status, out] = await engineRoute({
        method: 'GET',
        path: `/api/enrollments${suffix}`,
        actor,
        query: url.searchParams,
      });
      return json(status, out);
    } catch {
      return json(503, { error: 'enrollment_unavailable' });
    }
  };
}
