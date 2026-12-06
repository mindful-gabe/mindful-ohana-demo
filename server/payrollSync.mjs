// §53.8. Server-only adapter. OFF everywhere until a person authorizes a test row.
import crypto from 'node:crypto';
export const PAYROLL_SHEET = '14fbUnm0nPnNhV9b2jpzH4_crRbto6pTY_7Q8NYoyzRU';
export const PAYROLL_FORM = '1Qq2O_D0Nl003ss4OQ5ifJJbCfSHgyqpUDYv4zkyMOd4';
export const EXPORT_MAP_KEY = 'payroll-map-v1';
export const payrollSyncEnabled = (env = {}) => /^(1|on|true)$/i.test(String(env.MIMA_PAYROLL_SYNC || '').trim());
export function payrollRow(shift, mapping, tz = 'Pacific/Honolulu') {
  if (!shift.outAt || shift.voided || !mapping?.name || !mapping?.email) throw new Error('payroll_mapping_required');
  const parts = (at) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  const a = parts(shift.inAt), b = parts(shift.outAt);
  return [shift.outAt, mapping.email, mapping.name, `${a.year}-${a.month}-${a.day}`, `${a.hour}:${a.minute}`, `${b.hour}:${b.minute}`, 0, `iPad clock ${shift.id}`];
}
export function createPayrollSync({ store, enabled = false, transport, now = () => Date.now(), tz = 'Pacific/Honolulu' }) {
  const running = new Map();
  async function sync(shift, coachKey) {
    if (!enabled || !shift.outAt || shift.voided) return { status: 'off' };
    const key = `payroll-sync:${shift.id}`;
    const prior = await store.get(key);
    if (prior) return prior; // pending/uncertain also stops resends; a person reconciles it
    const mapping = (await store.get(EXPORT_MAP_KEY))?.exports?.[coachKey];
    const row = payrollRow(shift, mapping, tz);
    if (!transport) throw new Error('payroll_transport_required');
    await store.set(key, { status: 'pending', at: new Date(now()).toISOString(), note: row[7] });
    try {
      const receipt = await transport.submit({ shiftId: shift.id, row });
      const done = { status: 'sent', at: new Date(now()).toISOString(), receipt: receipt.id || shift.id };
      await store.set(key, done);
      return done;
    } catch {
      const held = { status: 'uncertain', at: new Date(now()).toISOString() };
      await store.set(key, held);
      return held;
    }
  }
  return (shift, coachKey) => {
    if (running.has(shift.id)) return running.get(shift.id);
    const task = sync(shift, coachKey);
    running.set(shift.id, task);
    return task.finally(() => { if (running.get(shift.id) === task) running.delete(shift.id); });
  };
}
export function appsScriptTransport({ url, secret, fetchImpl = globalThis.fetch }) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url || '') || !secret) throw new Error('payroll_transport_config');
  return { async submit(payload) {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, ...payload }) });
    const body = await r.json();
    if (!r.ok || body.ok !== true || body.shiftId !== payload.shiftId) throw new Error('payroll_transport_failed');
    return { id: payload.shiftId };
  } };
}
/** Fallback writes ONLY the new input tab, never Responses_NEVER_SORT or formulas. */
export function sheetsTransport({ accessToken, fetchImpl = globalThis.fetch }) {
  return { async submit({ shiftId, row }) {
    const token = await accessToken();
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${PAYROLL_SHEET}/values/`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const check = await fetchImpl(`${base}App_Clock_Sessions!H:H`, { headers });
    if (!check.ok) throw new Error('payroll_transport_failed');
    const prior = await check.json();
    if (prior.values?.some((v) => v[0] === row[7])) return { id: shiftId };
    const r = await fetchImpl(`${base}App_Clock_Sessions!A:H:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', headers, body: JSON.stringify({ values: [row] }) });
    if (!r.ok) throw new Error('payroll_transport_failed');
    return { id: shiftId };
  } };
}
export function serviceAccountToken({ email, privateKey, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  return async () => {
    const sec = Math.floor(now() / 1000);
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: 'https://oauth2.googleapis.com/token', iat: sec, exp: sec + 3600 })}`;
    const jwt = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
    const r = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString() });
    const body = await r.json();
    if (!r.ok || !body.access_token) throw new Error('payroll_token_failed');
    return body.access_token;
  };
}
export function payrollTransport(env, fetchImpl) {
  if (!payrollSyncEnabled(env)) return null;
  if (env.MIMA_PAYROLL_TRANSPORT === 'apps-script') return appsScriptTransport({ url: env.MIMA_PAYROLL_SCRIPT_URL, secret: env.MIMA_PAYROLL_SCRIPT_SECRET, fetchImpl });
  if (env.MIMA_PAYROLL_TRANSPORT === 'sheets') return sheetsTransport({ accessToken: serviceAccountToken({ email: env.MIMA_PAYROLL_SERVICE_EMAIL, privateKey: env.MIMA_PAYROLL_PRIVATE_KEY, fetchImpl }), fetchImpl });
  throw new Error('payroll_transport_required');
}
