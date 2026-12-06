// Who is this family? Identity (email / phone) -> Guardians records -> their children.
// Two adapters with the same shape:
//   memoryDirectory(fixture)    dev, tests, screenshots (made-up people only)
//   airtableDirectory(cfg)      READ-ONLY by construction: the client only has a GET method.
import { friendlyClassName } from '../mapping.mjs';
import { last10 } from './otp.mjs';

export const AT = Object.freeze({
  guardians: 'tblDemoYzEzPfdHry',
  students: 'tblDemoYbCKcAQWGf',
  enrollments: 'tblDemouxUHCNlnbX',
  classes: 'tblDemoSCRuFZWgTH',
  attendances: 'tblDemoBtlcYXsjdg',
  G: Object.freeze({ first: 'fldDemoGuUXsqqGPT', last: 'fldDemobGQEKwlEMh', adminNotes: 'fldDemousBRXBHnsi', email: 'fldDemoDjmwMfypAq', phone: 'fldDemoLGGfDkUdCu', to1: 'fldDemoBCujxVWrJU', to2: 'fldDemootkjXSBKGv', to3: 'fldDemoIAzQPnnlDs', smsPromos: 'fldDemogCIEpiDBGI', smsSurveys: 'fldDemoaylARroCjH' }),
  S: Object.freeze({ first: 'fldDemoGBkxrkzESK', last: 'fldDemoDfDwqWDFou', photo: 'fldDemotSFyTotrZn', rank: 'fldDemoKTfdDOUabq', firstDay: 'fldDemoXHhJxXOYZf', enrollments: 'fldDemoofxtKcmxeY', g1: 'fldDemonUmkYYivIQ', g2: 'fldDemobmGqXotVHR', g3: 'fldDemorEzneJNNav', rel1: 'fldDemomkhblsCVAb', rel2: 'fldDemoduziIRFwLM', rel3: 'fldDemomztrLYErJs' }),
  E: Object.freeze({ student: 'fldDemoTYEQJkdOCx', status: 'fldDemoqJSITiVjfF', classLink: 'fldDemoeFWHxbNLBq', firstDay: 'fldDemomgEDiquecf', lastDay: 'fldDemoJDzLfbHsfn', pauseStart: 'fldDemotrdkuiZBlE', pauseEnd: 'fldDemoZTTxioMuvD', presents60Any: 'fldDemonnbtCOfEkO' }),
  C: Object.freeze({ name: 'fldDemoTlTjehkjWX', day: 'fldDemogACBpmIYPe', ageGroup: 'fldDemohczYSaQooD', totalSpots: 'fldDemoeAtpWskDkc', spotsOpen: 'fldDemoewNvrcSVQW', active: 'fldDemoVjQSTgbQeO' }),
  A: Object.freeze({ student: 'fldDemoNGvSZjUkeG', classLink: 'fldDemovHFTpZsbKZ', date: 'fldDemoGnUMhzyagw', present: 'fldDemoRJZCnyniBR' }),
});

const isRec = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);
const txt = (v) => (Array.isArray(v) ? txt(v[0]) : v && typeof v === 'object' && 'name' in v ? String(v.name) : v == null ? null : String(v));
const ids = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.id : x)).filter(isRec) : []);
const yes = (v) => /^(yes|y|true|opted.?in)/i.test(txt(v) ?? '');

/** "Tue 4pm Samurai Squad" -> { day: "Tue", time: "4pm", title: "Samurai Squad" }. */
export function splitClassName(friendly) {
  const m = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s+(.*)$/i.exec(String(friendly || '').trim());
  if (!m) return { day: null, time: null, title: friendly || null };
  return { day: m[1].slice(0, 3), time: m[2].replace(/\s+/g, '').toLowerCase(), title: m[3].trim() };
}

export function memoryDirectory(fixture) {
  const guardians = new Map(fixture.guardians.map((g) => [g.id, g]));
  const students = new Map(fixture.students.map((s) => [s.id, s]));
  return {
    name: 'memory',
    async findGuardiansByEmail(email) {
      const e = String(email).trim().toLowerCase();
      return fixture.guardians.filter((g) => g.email && g.email.toLowerCase() === e).map((g) => g.id);
    },
    async findGuardiansByPhone(phone) {
      const d = last10(phone);
      return fixture.guardians.filter((g) => g.phone && last10(g.phone) === d).map((g) => g.id);
    },
    async loadFamily(guardianIds) {
      const gs = guardianIds.map((id) => guardians.get(id)).filter(Boolean);
      const kidIds = [...new Set(gs.flatMap((g) => g.studentIds))];
      return {
        guardians: gs.map((g) => ({ id: g.id, firstName: g.firstName, smsPromos: !!g.smsPromos, smsSurveys: !!g.smsSurveys })),
        children: kidIds.map((id) => students.get(id)).filter(Boolean).map((s) => structuredClone(s)),
      };
    },
    /** Server-only: contact details for coach-approved messages. Never returned to a browser unmasked. */
    async guardianContacts(guardianIds) {
      return guardianIds.map((id) => guardians.get(id)).filter(Boolean).map((g) => ({ id: g.id, firstName: g.firstName, email: g.email || null, phone: g.phone || null }));
    },
    /** Server-only read: guardians' names, contact and opt-ins (the change-request screens mask contact for display). */
    async loadGuardianProfiles(guardianIds) {
      return guardianIds.map((id) => guardians.get(id)).filter(Boolean).map((g) => ({ id: g.id, firstName: g.firstName || '', lastName: g.lastName || '', email: g.email || '', phone: g.phone || '', adminNotes: g.adminNotes || '', smsPromos: !!g.smsPromos, smsSurveys: !!g.smsSurveys }));
    },
    async listClasses() {
      return structuredClone(fixture.classes);
    },
    async loadStudents(ids) {
      return ids.map((id) => students.get(id)).filter(Boolean).map((s) => structuredClone(s));
    },
    async loadStudentFull(id) {
      const st = students.get(id);
      return st ? structuredClone(st) : null;
    },
    /** Dev/test fixture helper: whether any signed-in guardian record is the paying guardian for billing. */
    async isBillingPayer(guardianIds) {
      const gs = (guardianIds || []).map((id) => guardians.get(id)).filter(Boolean);
      return gs.some((g) => g.paysBilling !== false);
    },
    /** Family photos P1: the students currently enrolled in one class (staff tagging only). */
    async classRoster(classId) {
      return fixture.students
        .filter((s) => (s.enrollments || []).some((e) => e.classId === classId && /^enrolled!|trial|make.?up|paused/i.test(e.status || '')))
        .map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName }));
    },
  };
}

export function airtableDirectory({ baseId, pat, fetchImpl = globalThis.fetch, today = () => new Date().toISOString().slice(0, 10) }) {
  if (!baseId || !/^app[A-Za-z0-9]{14}$/.test(baseId)) throw new Error('FAMILY_AIRTABLE_BASE_ID missing');
  if (!pat) throw new Error('FAMILY_AIRTABLE_PAT missing');
  const root = `https://api.airtable.com/v0/${baseId}`;
  // The ONLY network method. There is no create/update/delete in this module.
  async function get(table, params) {
    const qs = new URLSearchParams({ returnFieldsByFieldId: 'true', ...params.base });
    for (const f of params.fields || []) qs.append('fields[]', f);
    const records = [];
    let offset;
    let pages = 0;
    do {
      if (offset) qs.set('offset', offset);
      const res = await fetchImpl(`${root}/${table}?${qs}`, { method: 'GET', headers: { authorization: `Bearer ${pat}` } });
      if (!res.ok) throw new Error(`airtable_${res.status}`);
      const page = await res.json();
      records.push(...(page.records || []));
      offset = page.offset;
      pages++;
    } while (offset && pages < (params.maxPages || 5));
    return records;
  }
  let rosterCache = null;
  const byIds = (list) => (list.length === 1 ? `RECORD_ID()='${list[0]}'` : `OR(${list.map((i) => `RECORD_ID()='${i}'`).join(',')})`);
  const esc = (s) => String(s).replace(/["\\]/g, '');
  const G = AT.G;
  const S = AT.S;
  const E = AT.E;
  const C = AT.C;
  /** Students + their current enrollments (read-only). Shared by loadFamily and the kid app (Phase 8). */
  async function childrenFor(kidIds) {
    const srecs = kidIds.length ? await get(AT.students, { base: { filterByFormula: byIds(kidIds) }, fields: [S.first, S.last, S.photo, S.rank, S.firstDay, S.enrollments], maxPages: 1 }) : [];
    const enrIds = [...new Set(srecs.flatMap((r) => ids(r.fields[S.enrollments])))].slice(0, 60);
    const erecs = enrIds.length ? await get(AT.enrollments, { base: { filterByFormula: byIds(enrIds) }, fields: Object.values(E), maxPages: 2 }) : [];
    const enrById = new Map(erecs.map((r) => [r.id, r]));
    const t = today();
    return srecs.map((r) => {
      const f = r.fields;
      const enrollments = ids(f[S.enrollments])
        .map((id) => enrById.get(id))
        .filter(Boolean)
        .map((e) => ({
          id: e.id,
          classId: ids(e.fields[E.classLink])[0] || null,
          status: txt(e.fields[E.status]),
          firstDay: txt(e.fields[E.firstDay]),
          lastDay: txt(e.fields[E.lastDay]),
          pauseStart: txt(e.fields[E.pauseStart]),
          pauseEnd: txt(e.fields[E.pauseEnd]),
          presents60: Number(e.fields[E.presents60Any] ?? 0) || 0,
        }));
      const firstDays = enrollments.map((e) => e.firstDay).filter(Boolean).sort();
      const photo = Array.isArray(f[S.photo]) && f[S.photo][0] ? f[S.photo][0].thumbnails?.large?.url || f[S.photo][0].url : null;
      return {
        id: r.id,
        firstName: txt(f[S.first]) || '',
        lastName: txt(f[S.last]) || '',
        photoUrl: photo,
        rank: txt(f[S.rank]),
        firstDay: txt(f[S.firstDay]) || firstDays[0] || null,
        classes60: Math.max(0, ...enrollments.map((e) => e.presents60)),
        enrollments: enrollments.filter((e) => /^enrolled!|trial|make.?up|paused/i.test(e.status || '') && (!e.lastDay || e.lastDay >= t)),
        history: [],
      };
    });
  }

  return {
    name: 'airtable',
    async findGuardiansByEmail(email) {
      const e = esc(String(email).trim().toLowerCase());
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return [];
      const recs = await get(AT.guardians, { base: { filterByFormula: `LOWER(TRIM({email}))="${e}"`, pageSize: '10' }, fields: [G.first], maxPages: 1 });
      return recs.map((r) => r.id);
    },
    async findGuardiansByPhone(phone) {
      const d = last10(phone);
      if (!/^\d{10}$/.test(d)) return [];
      const recs = await get(AT.guardians, { base: { filterByFormula: `RIGHT(REGEX_REPLACE({phone}&"", "[^0-9]", ""), 10)="${d}"`, pageSize: '10' }, fields: [G.first], maxPages: 1 });
      return recs.map((r) => r.id);
    },
    /** Server-only (read): contact details for coach-approved messages. Never returned to a browser unmasked. */
    async guardianContacts(guardianIds) {
      const gids = guardianIds.filter(isRec).slice(0, 6);
      if (!gids.length) return [];
      const recs = await get(AT.guardians, { base: { filterByFormula: byIds(gids) }, fields: [G.first, G.email, G.phone], maxPages: 1 });
      return recs.map((r) => ({ id: r.id, firstName: txt(r.fields[G.first]) || '', email: txt(r.fields[G.email]) || null, phone: txt(r.fields[G.phone]) || null }));
    },
    async loadGuardianProfiles(guardianIds) {
      const gids = guardianIds.filter(isRec).slice(0, 6);
      if (!gids.length) return [];
      const recs = await get(AT.guardians, { base: { filterByFormula: byIds(gids) }, fields: [G.first, G.last, G.email, G.phone, G.adminNotes, G.smsPromos, G.smsSurveys], maxPages: 1 });
      return recs.map((r) => ({ id: r.id, firstName: txt(r.fields[G.first]) || '', lastName: txt(r.fields[G.last]) || '', email: txt(r.fields[G.email]) || '', phone: txt(r.fields[G.phone]) || '', adminNotes: typeof r.fields[G.adminNotes] === 'string' ? r.fields[G.adminNotes] : '', smsPromos: yes(r.fields[G.smsPromos]), smsSurveys: yes(r.fields[G.smsSurveys]) }));
    },
    async loadFamily(guardianIds) {
      const gids = guardianIds.filter(isRec);
      if (!gids.length) return { guardians: [], children: [] };
      const grecs = await get(AT.guardians, { base: { filterByFormula: byIds(gids) }, fields: [G.first, G.to1, G.to2, G.to3, G.smsPromos, G.smsSurveys], maxPages: 1 });
      const kidIds = [...new Set(grecs.flatMap((r) => [...ids(r.fields[G.to1]), ...ids(r.fields[G.to2]), ...ids(r.fields[G.to3])]))].slice(0, 12);
      const children = await childrenFor(kidIds);
      return { guardians: grecs.map((r) => ({ id: r.id, firstName: txt(r.fields[G.first]) || '', smsPromos: yes(r.fields[G.smsPromos]), smsSurveys: yes(r.fields[G.smsSurveys]) })), children };
    },
    /** Phase 8: one student with current enrollments (and history when the directory has it). */
    async loadStudentFull(studentId) {
      if (!isRec(studentId)) return null;
      return (await childrenFor([studentId]))[0] || null;
    },
    async loadStudents(studentIds) {
      const list = [...new Set(studentIds.filter(isRec))].slice(0, 100);
      const out = [];
      for (let i = 0; i < list.length; i += 25) {
        const part = list.slice(i, i + 25);
        const recs = await get(AT.students, { base: { filterByFormula: byIds(part) }, fields: [S.first, S.last, S.photo, S.rank, S.firstDay], maxPages: 1 });
        for (const r of recs) {
          const f = r.fields;
          const photo = Array.isArray(f[S.photo]) && f[S.photo][0] ? f[S.photo][0].thumbnails?.large?.url || f[S.photo][0].url : null;
          // Verified-record extras (promotions, awards, assistant hours) need a Rank-Promotions read.
          out.push({ id: r.id, firstName: txt(f[S.first]) || '', lastName: txt(f[S.last]) || '', photoUrl: photo, rank: txt(f[S.rank]), firstDay: txt(f[S.firstDay]), enrollments: [], record: {} });
        }
      }
      return out;
    },
    /**
     * Family photos P1: the students currently enrolled in one class, for staff photo tagging (read only). Enrollments are read
     * with field ids and filtered here (a formula on the linked class would depend on field names); cached 10 minutes.
     */
    async classRoster(classId) {
      if (!isRec(classId)) return [];
      if (!rosterCache || rosterCache.at < Date.now() - 600_000) {
        const recs = await get(AT.enrollments, { base: { pageSize: '100' }, fields: [E.student, E.classLink, E.status, E.lastDay], maxPages: 15 });
        const t = today();
        rosterCache = {
          at: Date.now(),
          rows: recs
            .map((r) => ({ student: ids(r.fields[E.student])[0], classes: ids(r.fields[E.classLink]), status: txt(r.fields[E.status]) || '', lastDay: txt(r.fields[E.lastDay]) }))
            .filter((e) => e.student && /^enrolled!|trial|make.?up|paused/i.test(e.status) && (!e.lastDay || e.lastDay >= t)),
        };
      }
      const sids = [...new Set(rosterCache.rows.filter((e) => e.classes.includes(classId)).map((e) => e.student))];
      const kids = await this.loadStudents(sids);
      return kids.map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName })).sort((a, b) => a.firstName.localeCompare(b.firstName));
    },
    async listClasses() {
      const recs = await get(AT.classes, { base: { filterByFormula: `{active_or_inactive}="Active: Current"` }, fields: Object.values(C), maxPages: 2 });
      return recs
        .map((r) => {
          const raw = txt(r.fields[C.name]) || '';
          const friendly = friendlyClassName(raw);
          const code = (/^(ID_\w+|#\d+)/i.exec(raw) || [])[1] || null;
          const parts = splitClassName(friendly);
          const open = Number(r.fields[C.spotsOpen]);
          return { id: r.id, code, name: friendly, title: parts.title, day: parts.day, time: parts.time, ageGroup: txt(r.fields[C.ageGroup]), spotsOpen: Number.isFinite(open) ? open : null };
        })
        .filter((c) => c.name);
    },
  };
}
