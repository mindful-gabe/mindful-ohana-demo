// Family request validation and storage for schema version 1.
// Billing-risk requests are ALWAYS stored as "new" for Renee; nothing here touches Spark, Square or Airtable.
import crypto from 'node:crypto';

export const REQUEST_SCHEMA = 1;
export const REQUEST_TYPES = Object.freeze({
  makeup: 'low',
  trial: 'low',
  absence: 'info',
  pause: 'billing',
  class_switch: 'billing',
  class_add: 'billing',
  class_drop: 'billing',
  cancel: 'billing',
  card_update: 'billing',
  gi_order: 'low',
  contact_prefs: 'low',
  question: 'info',
  account_link: 'info',
  profile_change: 'low', // t281u: created by the dedicated path in handler.mjs (server reads the before value); never via validateRequest
});
export const STATUSES = Object.freeze(['new', 'in_review', 'approved', 'declined', 'done', 'withdrawn']);
/** Types that need no child (whole-family). */
const FAMILY_LEVEL = new Set(['card_update', 'contact_prefs', 'question', 'account_link', 'trial', 'gi_order']);

export class RequestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400_000);
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const DAY_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const dowOf = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
const pretty = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

function only(payload, allowed) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new RequestError('bad_payload', 'Payload must be an object.');
  for (const k of Object.keys(payload)) if (!allowed.includes(k)) throw new RequestError('bad_payload', `Unexpected field "${k}".`);
  return payload;
}
function needDate(v, name, { today, notBefore = today, maxAhead = 180 } = {}) {
  if (!isDate(v)) throw new RequestError('bad_date', `${name} must be a date.`);
  if (notBefore && v < notBefore) throw new RequestError('bad_date', `${name} can't be in the past.`);
  if (today && daysBetween(today, v) > maxAhead) throw new RequestError('bad_date', `${name} is too far ahead.`);
  return v;
}
function needClass(id, classes, { onDate } = {}) {
  const c = classes.find((x) => x.id === id);
  if (!c) throw new RequestError('bad_class', 'Pick a class from the schedule.');
  if (onDate && c.day && DAY_IDX[c.day] !== dowOf(onDate)) throw new RequestError('bad_date', `${c.name} meets on ${c.day}.`);
  return c;
}

/**
 * Validate one request. ctx = { child|null, children, classes, today, flags }.
 * Returns { risk, payload (clean), summary, status, autoApplied }.
 */
export function validateRequest(type, rawPayload, ctx) {
  const risk = REQUEST_TYPES[type];
  if (!risk) throw new RequestError('bad_type', 'Unknown request type.');
  const { child, classes = [], today, flags = {} } = ctx;
  if (!FAMILY_LEVEL.has(type) && !child) throw new RequestError('need_child', 'Pick a child first.');
  const name = child ? `${child.firstName} ${child.lastName}`.trim() : 'Family';
  let p;
  let summary;
  let status = 'new';
  let autoApplied = false;
  switch (type) {
    case 'makeup': {
      p = only(rawPayload, ['classId', 'date', 'missedDate']);
      const date = needDate(p.date, 'Make-up date', { today, maxAhead: 60 });
      const c = needClass(p.classId, classes, { onDate: date });
      const missed = p.missedDate ? needDate(p.missedDate, 'Missed date', { today, notBefore: null }) : null;
      p = { classId: c.id, date, ...(missed ? { missedDate: missed } : {}) };
      summary = `Make-up for ${name}: ${c.name}, ${pretty(date)}`;
      if (flags.selfServeMakeups && typeof c.spotsOpen === 'number' && c.spotsOpen > 0) {
        status = 'done';
        autoApplied = true;
      }
      break;
    }
    case 'trial': {
      p = only(rawPayload, ['classId', 'date', 'firstName', 'lastName', 'age']);
      const date = needDate(p.date, 'Trial date', { today, maxAhead: 60 });
      const c = needClass(p.classId, classes, { onDate: date });
      const first = clean(p.firstName, 40);
      if (!first) throw new RequestError('bad_payload', "Add the student's first name.");
      const age = p.age == null || p.age === '' ? null : Number(p.age);
      if (age != null && (!Number.isInteger(age) || age < 3 || age > 99)) throw new RequestError('bad_payload', 'Age looks off.');
      p = { classId: c.id, date, firstName: first, lastName: clean(p.lastName, 40), ...(age != null ? { age } : {}) };
      summary = `Trial: ${first} ${p.lastName}`.trim() + ` in ${c.name}, ${pretty(date)}`;
      break;
    }
    case 'absence': {
      p = only(rawPayload, ['date', 'classId', 'reason']);
      const date = needDate(p.date, 'Date', { today, maxAhead: 60 });
      const reason = ['sick', 'travel', 'school', 'other'].includes(p.reason) ? p.reason : 'other';
      const c = p.classId ? needClass(p.classId, classes) : null;
      p = { date, reason, ...(c ? { classId: c.id } : {}) };
      summary = `${name} will miss ${c ? c.name + ' ' : 'class '}on ${pretty(date)} (${reason})`;
      break;
    }
    case 'pause': {
      p = only(rawPayload, ['startDate', 'endDate', 'reason']);
      const start = needDate(p.startDate, 'Pause start', { today, maxAhead: 120 });
      const end = needDate(p.endDate, 'Pause end', { today, maxAhead: 240 });
      if (end < start) throw new RequestError('bad_date', 'The pause has to end after it starts.');
      if (daysBetween(start, end) > 90) throw new RequestError('bad_date', 'Pauses can be up to 90 days. For longer, send us a message.');
      p = { startDate: start, endDate: end, reason: clean(p.reason, 200) };
      summary = `Pause for ${name}: ${pretty(start)} to ${pretty(end)}`;
      break;
    }
    case 'class_switch': {
      p = only(rawPayload, ['fromEnrollmentId', 'toClassId', 'startDate']);
      const from = (child.enrollments || []).find((e) => e.id === p.fromEnrollmentId);
      if (!from) throw new RequestError('bad_enrollment', 'Pick one of the current classes.');
      const to = needClass(p.toClassId, classes);
      if (to.id === from.classId) throw new RequestError('bad_class', "That's the same class.");
      const start = needDate(p.startDate, 'Start date', { today, maxAhead: 90 });
      const fromName = classes.find((c) => c.id === from.classId)?.name || 'current class';
      p = { fromEnrollmentId: from.id, toClassId: to.id, startDate: start };
      summary = `Switch ${name}: ${fromName} -> ${to.name}, from ${pretty(start)}`;
      break;
    }
    case 'class_add': {
      p = only(rawPayload, ['toClassId', 'startDate']);
      const to = needClass(p.toClassId, classes);
      if ((child.enrollments || []).some((e) => e.classId === to.id)) throw new RequestError('bad_class', `${child.firstName} is already in ${to.name}.`);
      const start = needDate(p.startDate, 'Start date', { today, maxAhead: 90 });
      p = { toClassId: to.id, startDate: start };
      summary = `Add a class for ${name}: ${to.name}, from ${pretty(start)}`;
      break;
    }
    case 'class_drop': {
      p = only(rawPayload, ['enrollmentId', 'lastDate']);
      const e = (child.enrollments || []).find((x) => x.id === p.enrollmentId);
      if (!e) throw new RequestError('bad_enrollment', 'Pick one of the current classes.');
      const last = needDate(p.lastDate, 'Last day', { today, maxAhead: 90 });
      p = { enrollmentId: e.id, lastDate: last };
      summary = `Drop ${classes.find((c) => c.id === e.classId)?.name || 'a class'} for ${name}, last day ${pretty(last)}`;
      break;
    }
    case 'cancel': {
      p = only(rawPayload, ['lastDate', 'reason', 'triedPause']);
      const last = needDate(p.lastDate, 'Last day', { today, maxAhead: 120 });
      p = { lastDate: last, reason: clean(p.reason, 300), triedPause: p.triedPause === true };
      summary = `Cancel membership for ${name}, last day ${pretty(last)}`;
      break;
    }
    case 'card_update': {
      only(rawPayload ?? {}, []);
      p = {};
      summary = 'Send a secure link to update the card on file';
      break;
    }
    case 'gi_order': {
      p = only(rawPayload, ['size', 'kind', 'sizeHelp', 'forStudentId']);
      const kind = p.kind === 'adult' ? 'adult' : 'child';
      p = { kind, size: clean(p.size, 12) || null, sizeHelp: p.sizeHelp === true };
      summary = `Gi (${kind}${p.size ? ', ' + p.size : ''})${p.sizeHelp ? ': help picking a size' : ''}${child ? ' for ' + name : ''}`;
      break;
    }
    case 'contact_prefs': {
      p = only(rawPayload, ['smsPromos', 'smsSurveys', 'email']);
      const out = {};
      for (const k of ['smsPromos', 'smsSurveys', 'email']) if (typeof p[k] === 'boolean') out[k] = p[k];
      if (!Object.keys(out).length) throw new RequestError('bad_payload', 'Nothing changed.');
      p = out;
      summary = 'Contact preferences: ' + Object.entries(out).map(([k, v]) => `${k} ${v ? 'on' : 'off'}`).join(', ');
      if (flags.selfServeContactPrefs) {
        status = 'done';
        autoApplied = true;
      }
      break;
    }
    case 'question': {
      p = only(rawPayload, ['topic', 'text']);
      const text = clean(p.text, 1000);
      if (!text) throw new RequestError('bad_payload', 'Write a short message.');
      p = { topic: clean(p.topic, 40) || 'general', text };
      summary = `Message: ${text.slice(0, 80)}`;
      break;
    }
    case 'account_link': {
      p = only(rawPayload, ['name', 'childNames']);
      p = { name: clean(p.name, 80), childNames: clean(p.childNames, 200) };
      if (!p.name) throw new RequestError('bad_payload', 'Add your name.');
      summary = `Connect ${p.name} to their family record (${p.childNames || 'children not given'})`;
      break;
    }
    default:
      throw new RequestError('bad_type', 'Unknown request type.');
  }
  return { risk, payload: p, summary, status, autoApplied };
}

/** Signature for a coach-reviewed family message (Gabe, 18 Nov 2026). */
export function reviewedSignOff(coachName, team = 'Mindful Martial Arts Team') {
  const who = String(coachName || '').trim().replace(/^coach\s+/i, '');
  return who ? `- ${team} (message reviewed by Coach ${who} for accuracy)` : `- ${team}`;
}

export function newRequestId() {
  return 'frq_' + crypto.randomBytes(15).toString('base64url');
}

export function memoryRequestStore() {
  const map = new Map();
  return {
    async put(r) {
      map.set(r.id, structuredClone(r));
    },
    async get(id) {
      const r = map.get(id);
      return r ? structuredClone(r) : null;
    },
    async listByFamily(familyId) {
      return [...map.values()].filter((r) => r.familyId === familyId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => structuredClone(r));
    },
    async listAll() {
      return [...map.values()].map((r) => structuredClone(r));
    },
  };
}

/** Netlify Blobs store "family-requests" (key gym/id). getStore is injected so tests don't need Netlify. */
export function blobsRequestStore(getStore, gym) {
  const store = getStore({ name: 'family-requests', consistency: 'strong' });
  return {
    async put(r) {
      await store.setJSON(`${gym}/${r.id}`, r);
    },
    async get(id) {
      return (await store.get(`${gym}/${id}`, { type: 'json' })) || null;
    },
    async listByFamily(familyId) {
      const { blobs } = await store.list({ prefix: `${gym}/` });
      const out = [];
      for (const b of blobs.slice(-500)) {
        const r = await store.get(b.key, { type: 'json' });
        if (r && r.familyId === familyId) out.push(r);
      }
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async listAll() {
      const { blobs } = await store.list({ prefix: `${gym}/` });
      const out = [];
      for (const b of blobs.slice(-2000)) {
        const r = await store.get(b.key, { type: 'json' });
        if (r) out.push(r);
      }
      return out;
    },
  };
}

/** What a family may see of its own request (no guardian record ids, no admin note). */
export function publicRequest(r) {
  if (r.type === 'profile_change' && r.payload?.change) {
    const c = r.payload.change;
    const disp = (v) => (v == null || v === '' ? '(blank)' : c.type === 'email' ? String(v).replace(/^(.).*@/, '$1•••@') : c.type === 'phone' ? `(${String(v).replace(/\D/g, '').slice(-10, -7)}) •••-${String(v).replace(/\D/g, '').slice(-4)}` : String(v));
    return { id: r.id, type: r.type, risk: r.risk, status: r.status, studentId: r.studentId, studentName: r.studentName, summary: r.summary, familyNote: r.familyNote, createdAt: r.createdAt, updatedAt: r.updatedAt, reply: null, payload: { change: { label: c.label, kind: c.kind, before: disp(c.before), after: disp(c.after) } }, applied: r.applied === true };
  }
  const { id, type, risk, status, studentId, studentName, payload, summary, familyNote, createdAt, updatedAt, reply } = r;
  return { id, type, risk, status, studentId, studentName, payload, summary, familyNote, createdAt, updatedAt, reply: r.replyReview && r.replyReview.sentAt ? reply || null : null };
}
