// Adapter-driven business workflow. The server supplies its verified actor and confirmation callback.
import { ENROLL_FIELDS, ENROLL_STATUS as S, enrollmentFullness, validEnrollmentDate, countsEnrollmentSpot, isEnrollmentWriteBody } from './enrollmentRules.mjs';
const recId = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);
const requestId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const fail = (status, error) => { throw Object.assign(new Error(error), { status, code: error }); };
const key = (id) => `enrollwrite:v1:${id}`;
const fieldsOf = (rec) => rec?.fields || {};
const dateOn = (date, cls) => validEnrollmentDate(date) &&
  new Date(`${date}T00:00:00Z`).getUTCDay() === ['sun','mon','tue','wed','thu','fri','sat'].indexOf(String(cls.day ?? '').trim().slice(0, 3).toLowerCase());
export const ENROLL_PATH = /^\/api\/enrollments\/(add|undo|log|rec[A-Za-z0-9]{14}\/(?:remove|status|pause|enroll|trial-outcome))$/;
export function createEnrollmentWriteEngine({ enabled, fields: F = ENROLL_FIELDS }, { adapter, store, confirmPin, now = () => Date.now(), today = () => new Date(now() - 36_000_000).toISOString().slice(0, 10) }) {
  const snapshot = (rec) => Object.fromEntries(Object.values(F).map((id) => [id, rec.fields?.[id] ?? null]));
  // Serialize read/check/log/write within this runtime. Durable pending entries block uncertain retries.
  let chain = Promise.resolve();
  const serial = (fn) => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
  async function fullness(classId) {
    const cls = await adapter.classRecord(classId);
    const result = await adapter.listEnrollments();
    if (!result.complete) fail(503, 'incomplete_enrollments');
    return enrollmentFullness(result.records.filter((r) => fieldsOf(r)[F.classLink]?.includes(classId)).map((r) => ({ status: fieldsOf(r)[F.status], lastDay: fieldsOf(r)[F.lastDay] })), cls?.capacity, today());
  }
  async function execute(action, id, body, actor) {
    if (!requestId(body.requestId)) fail(400, 'bad_request');
    const allowed = {
      add: ['studentId','classId','kind','firstDay'], remove: ['lastDay','reason'],
      status: ['status','lastDay'], pause: ['pauseStart','pauseEnd','holdSpot'],
      enroll: ['firstDay'], 'trial-outcome': ['outcome'], undo: ['logId'],
    }[action];
    if (!allowed || Object.keys(body).some((k) => !['requestId','pin',...allowed].includes(k))) fail(400, 'bad_request');
    // Never persist the confirmation value. Fingerprint only the validated business input.
    const input = Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'pin'));
    const fingerprint = JSON.stringify({ action, id, input });
    const previous = await store.get(key(body.requestId));
    if (previous) {
      if (previous.fingerprint !== fingerprint || previous.actor !== actor) fail(409, 'request_id_reused');
      if (previous.result !== 'applied') fail(409, 'write_uncertain');
      return { ok: true, duplicate: true, entry: previous };
    }
    let current, fields, classId, undoOf;
    if (action === 'undo') {
      if (!requestId(body.logId)) fail(400, 'bad_request');
      undoOf = await store.get(key(body.logId));
      if (!undoOf || undoOf.result !== 'applied' || undoOf.action === 'undo') fail(404, 'not_found');
      if (undoOf.undoneBy) fail(409, 'already_undone');
      if (now() - Date.parse(undoOf.at) > 600_000 || now() < Date.parse(undoOf.at)) fail(409, 'undo_expired');
      current = await adapter.getEnrollment(undoOf.enrollmentId);
      if (!current) fail(409, 'changed_since');
      if (undoOf.scope && Object.entries(undoOf.scope).some(([k, v]) => !same(fieldsOf(current)[k], v))) fail(409, 'changed_since');
      if (Object.entries(undoOf.after).some(([k,v]) => !same(fieldsOf(current)[k], v))) fail(409, 'changed_since');
      // Undo a CREATE by retaining its links/history and marking Previously Enrolled, never deleting it.
      fields = undoOf.created ? { [F.status]: S.previous, [F.defaultDetail]: 'Chose Not To Enroll' } : undoOf.before;
      if (!isEnrollmentWriteBody({ fields, typecast: false }, { restore: true }, F)) fail(409, 'legacy_status_requires_review');
      classId = fieldsOf(current)[F.classLink]?.[0];
    } else if (action === 'add') {
      if (!recId(body.studentId) || !recId(body.classId) || !['enrolled','waitlist'].includes(body.kind)) fail(400, 'bad_request');
      const cls = await adapter.classRecord(body.classId);
      if (!cls || !await adapter.studentExists(body.studentId)) fail(404, 'not_found');
      if (!dateOn(body.firstDay, cls)) fail(400, 'class_weekday_required');
      const list = await adapter.listEnrollments();
      if (!list.complete) fail(503, 'incomplete_enrollments');
      if (list.records.some((r) => fieldsOf(r)[F.student]?.includes(body.studentId) && fieldsOf(r)[F.classLink]?.includes(body.classId) &&
          ![S.previous, S.remove].includes(fieldsOf(r)[F.status]) && (!fieldsOf(r)[F.lastDay] || fieldsOf(r)[F.lastDay] >= today()))) fail(409, 'already_in_class');
      fields = { [F.student]: [body.studentId], [F.classLink]: [body.classId], [F.status]: body.kind === 'enrolled' ? S.enrolled : S.waitlist,
        [F.firstDay]: body.firstDay, [F.defaultDetail]: body.kind === 'enrolled' ? 'Regular' : 'Chose Not To Enroll' };
      classId = body.classId;
    } else {
      current = await adapter.getEnrollment(id);
      if (!current) fail(404, 'not_found');
      const f = fieldsOf(current);
      // Trial cleanup can include orphaned legacy trials, but other actions need a single class.
      classId = f[F.classLink]?.[0];
      const cls = classId && await adapter.classRecord(classId);
      if (action !== 'trial-outcome' && (!cls || f[F.classLink].length !== 1)) fail(409, 'class_required');
      if (action === 'trial-outcome') {
        if (f[F.status] !== S.trial || body.outcome !== 'not-continuing') fail(400, 'trial_required');
        fields = { [F.status]: S.previous, [F.defaultDetail]: 'Chose Not To Enroll' };
      } else if (action === 'pause') {
        if (!countsEnrollmentSpot(f[F.status]) && f[F.status] !== S.released) fail(409, 'active_enrollment_required');
        if (typeof body.holdSpot !== 'boolean' || !dateOn(body.pauseStart, cls) || !dateOn(body.pauseEnd, cls) || body.pauseStart >= body.pauseEnd || (f[F.firstDay] && body.pauseStart < f[F.firstDay]) || (f[F.lastDay] && body.pauseEnd > f[F.lastDay])) fail(400, 'bad_pause_dates');
        fields = { [F.status]: body.holdSpot ? S.held : S.released, [F.pauseStart]: body.pauseStart, [F.pauseEnd]: body.pauseEnd };
      } else if (action === 'enroll') {
        if (![S.waitlist, S.trial].includes(f[F.status])) fail(409, 'waitlist_or_trial_required');
        if (!dateOn(body.firstDay, cls)) fail(400, 'class_weekday_required');
        if (!Array.isArray(f[F.student]) || f[F.student].length !== 1) fail(409, 'student_required');
        const list = await adapter.listEnrollments();
        if (!list.complete) fail(503, 'incomplete_enrollments');
        if (list.records.some((r) => r.id !== current.id && fieldsOf(r)[F.student]?.includes(f[F.student][0]) && fieldsOf(r)[F.classLink]?.includes(classId) &&
            ![S.previous, S.remove].includes(fieldsOf(r)[F.status]) && (!fieldsOf(r)[F.lastDay] || fieldsOf(r)[F.lastDay] >= today()))) fail(409, 'already_in_class');
        fields = { [F.status]: S.enrolled, [F.firstDay]: body.firstDay, [F.lastDay]: null, [F.pauseStart]: null, [F.pauseEnd]: null, [F.defaultDetail]: 'Regular' };
      } else {
        if (!dateOn(body.lastDay, cls) || (f[F.firstDay] && body.lastDay < f[F.firstDay])) fail(400, 'bad_last_day');
        if (action === 'remove') {
          if (!['schedule','switching','reducing','not-continuing','other'].includes(body.reason)) fail(400, 'reason_required');
          if (body.lastDay > today()) fail(409, 'use_soon_status');
          fields = { [F.status]: S.remove, [F.lastDay]: body.lastDay };
        } else {
          if (!countsEnrollmentSpot(f[F.status]) && ![S.cancelling, S.switching, S.reducing, S.released].includes(f[F.status])) fail(409, 'active_enrollment_required');
          if (!['cancelling','switching','reducing'].includes(body.status)) fail(400, 'status_not_allowed');
          fields = { [F.status]: S[body.status], [F.lastDay]: body.lastDay };
        }
      }
    }
    const before = current ? Object.fromEntries(Object.keys(fields).map((k) => [k, snapshot(current)[k]])) : null;
    const entry = { id: body.requestId, fingerprint, actor, action, at: new Date(now()).toISOString(), enrollmentId: current?.id ?? null,
      classId: classId ?? null, scope: current ? { [F.student]: fieldsOf(current)[F.student] ?? null, [F.classLink]: fieldsOf(current)[F.classLink] ?? null } : null, before, after: fields, created: !current, result: 'pending', ...(undoOf ? { undoOf: undoOf.id } : {}) };
    await store.set(key(entry.id), entry); // Must succeed before touching Airtable.
    try {
      const written = current ? await adapter.patchEnrollment(current.id, fields, { restore: action === 'undo' }) : await adapter.createEnrollment(fields);
      entry.enrollmentId = written.id;
      entry.observedAfter = Object.fromEntries(Object.keys(fields).map((k) => [k, written.fields?.[k] ?? null]));
    } catch {
      // The upstream may have applied a timed-out request. Block replay; do not guess or create twice.
      entry.result = 'uncertain';
      await store.set(key(entry.id), entry);
      fail(502, 'write_uncertain');
    }
    entry.result = 'applied';
    await store.set(key(entry.id), entry);
    if (undoOf) await store.set(key(undoOf.id), { ...undoOf, undoneBy: entry.id });
    // Fullness is advisory: a read failure after a successful write must not suggest retrying the mutation.
    let capacity = null;
    try { if (classId) capacity = await fullness(classId); } catch { /* refresh separately */ }
    return { ok: true, entry, fullness: capacity };
  }
  return async function route({ method, path, body = {}, actor, query = new URLSearchParams() }) {
    if (!enabled || !ENROLL_PATH.test(path)) return [404, { error: 'route' }];
    if (!actor || actor.r !== 'admin' || !['gabe', 'renee', 'renee_v'].includes(actor.s)) return [403, { error: 'no_admin_session' }];
    const action = path.split('/').pop();
    if (method !== (action === 'log' ? 'GET' : 'POST')) return [405, { error: 'method' }];
    try {
      if (action === 'log') {
        if ([...query.keys()].some((k) => k !== 'requestId') || query.getAll('requestId').length !== 1 || !requestId(query.get('requestId'))) fail(400, 'bad_query');
        const entry = await store.get(key(query.get('requestId')));
        return entry ? [200, { entry }] : [404, { error: 'not_found' }];
      }
      if (query.size) fail(400, 'bad_query');
      // Fresh confirmation on every write, including duplicate retries and undo. Supplied by the existing auth core.
      if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.pin !== 'string' || !await confirmPin(body.pin, actor.s)) fail(403, 'pin_confirm_required');
      const out = await serial(() => execute(action, path.split('/')[3], body, actor.s));
      return [200, out];
    } catch (e) { return [e.status || 503, { error: e.code || 'enrollment_unavailable' }]; }
  };
}
