// In-memory Airtable for local tests: answers the list and PATCH calls the client makes and
// records every upstream request (method, url, body) so tests can prove what was sent.
export function createFakeAirtable(cfg, { records, tables = {} } = {}) {
  const F = cfg.fields;
  const store = new Map();
  const seed = records || [
    { id: 'recDemoRWluMXfUsr', fields: { fldDemoGnUMhzyagw: '2026-11-16', fldDemoFUVCIYeraR: ['Kai Test'], fldDemotvAQmBPRvs: ['#01_Mon_3pm'], fldDemorSfWeITcDx: 'Student' } },
    { id: 'recDemoUBxacKaamM', fields: { fldDemoGnUMhzyagw: '2026-11-16', fldDemoFUVCIYeraR: ['Lani Test'], fldDemotvAQmBPRvs: ['#01_Mon_3pm'], fldDemorSfWeITcDx: 'Student' } },
  ];
  for (const r of seed) store.set(r.id, structuredClone(r));
  const calls = [];
  let created = 0;
  const students = [
    { id: 'recDemoNYFEnFQkia', fields: { fldDemoanOklPBrtX: 'Finn Rowan', fldDemohdbCjvlnYN: 'yes', fldDemoOpchgloHXk: ['active student'] } },
    { id: 'recDemoTmNVWZLXAk', fields: { fldDemoanOklPBrtX: 'Bella Former', fldDemohdbCjvlnYN: 'no', fldDemoOpchgloHXk: ['former student'] } },
  ];
  const classesTbl = [{ id: 'recDemoMrGGgLEIUA', fields: {} }];
  // v1.7.4: read-only tables (Students / Classes / Enrollments / Historical_Attendances). `tables` adds or replaces lists.
  const readTables = {
    tblDemoYbCKcAQWGf: students,
    tblDemoSCRuFZWgTH: classesTbl,
    tblDemouxUHCNlnbX: [],
    tblDemopToUGowiRc: [],
    // v1.14.65 / v1.14.67: the TEST base's "Action Items v2 (LIVE schema)", made-up items for each section (Admin > Messages)
    tblDemotgRVEbhXac: [
      { id: 'recDemoSgOOgVaiyp', fields: { fldDemovsqaiVobsA: 'Call back about the Tuesday class time', fldDemoYYslGhUmmP: ['recDemoNYFEnFQkia'], fldDemooqiYYIzTlG: 'High', fldDemobONhSztcnY: '2026-11-20', fldDemolVkUTsMRBS: 'Due today/overdue', fldDemouVgeRiPXVC: 'Open', fldDemoQTuXNPlMaz: 'Concern', fldDemokuMrmlOocK: 'Demo automation', fldDemoyugvUBbYsE: '2026-11-19T20:00:00.000Z',
        fldDemoUQEjqlOenw: ['Pat Sample'], fldDemorGvYcuSSDb: '[Nov 19, 2026 10:00 AM HST] Bot: Pat asked if Tuesdays work instead of Mondays.\n[Nov 19, 2026 10:01 AM HST] Bot: Tue 3:10 Mini Ninjas has 2 spots. Should I offer it?',
        fldDemowVtsMhcsdy: 'Aloha Pat! Tuesday 3:10 Mini Ninjas has room. Want us to move Finn there starting next week?', fldDemoQuhfyRlQGt: 'Move Finn from Mon 3:10 to Tue 3:10 Mini Ninjas', fldDemonNBTejSrrC: 'Guardian 1' } },
      { id: 'recDemooDXBuVKDVI', fields: { fldDemovsqaiVobsA: 'Order two new size 3 uniforms', fldDemooqiYYIzTlG: 'Normal', fldDemobONhSztcnY: '2026-12-03', fldDemolVkUTsMRBS: 'Upcoming', fldDemouVgeRiPXVC: 'Open', fldDemoQTuXNPlMaz: 'Purchase', fldDemoyugvUBbYsE: '2026-11-21T20:00:00.000Z' } },
      { id: 'recDemorXYktLFVTM', fields: { fldDemovsqaiVobsA: 'Waiting to hear back about the make-up class', fldDemooqiYYIzTlG: 'Low', fldDemouVgeRiPXVC: 'Waiting on parent', fldDemoQTuXNPlMaz: 'Absence', fldDemoyugvUBbYsE: '2026-11-18T20:00:00.000Z' } },
      { id: 'recDemoSyZHnHqIMP', fields: { fldDemovsqaiVobsA: 'Card on file expired', fldDemooqiYYIzTlG: 'Critical', fldDemolVkUTsMRBS: 'Due today/overdue', fldDemouVgeRiPXVC: 'Open', fldDemoQTuXNPlMaz: 'Billing', fldDemoyugvUBbYsE: '2026-11-22T20:00:00.000Z' } },
    ],
    ...tables,
  };
  async function fetch(url, init = {}) {
    const u = new URL(url);
    calls.push({ method: init.method || 'GET', url: String(url), body: init.body ? JSON.parse(init.body) : undefined, auth: !!(init.headers && init.headers.Authorization) });
    // t269u: an attachment download (the fake stores attachments as data: URLs).
    if (u.protocol === 'data:') {
      const m = /^data:([^;,]+);base64,(.*)$/.exec(String(url));
      if (!m) return new Response('', { status: 404 });
      return new Response(Buffer.from(m[2], 'base64'), { status: 200, headers: { 'Content-Type': m[1] } });
    }
    // v1.8.2: Airtable content API (photo upload onto Students.main_photo) -> append and return the record.
    if (u.host === 'content.airtable.com') {
      const [, base, rec, field, op] = u.pathname.split('/').filter(Boolean);
      const stu = (readTables.tblDemoYbCKcAQWGf || students).find((x) => x.id === rec);
      if (base !== cfg.baseId || op !== 'uploadAttachment' || !stu) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
      const b = JSON.parse(init.body);
      const att = { id: 'att' + String(++created).padStart(14, '0'), url: `data:${b.contentType};base64,${b.file}`, filename: b.filename, type: b.contentType, size: Buffer.from(b.file, 'base64').length };
      stu.fields[field] = [...(stu.fields[field] || []), att];
      return new Response(JSON.stringify({ id: rec, fields: { [field]: stu.fields[field] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const parts = u.pathname.split('/').filter(Boolean); // v0, base, table, [rec]
    const ok = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (parts[1] !== cfg.baseId) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
    // v1.10.0: Rank_Promotion_Events (reads by formula + the SOTM create) and Ranks (reads by ID).
    if (parts[2] === 'tblDemoffthqwnhEe') {
      const list = (readTables.tblDemoffthqwnhEe ||= []);
      if (init.method === 'POST' && parts.length === 3) {
        const rec = { id: 'recEVT' + String(++created).padStart(11, '0'), createdTime: new Date().toISOString(), fields: { ...JSON.parse(init.body).fields } };
        list.push(rec);
        return ok(rec);
      }
      // v1.10.6: one event record (read) and the undo_status PATCH.
      if (parts.length === 4 && ['GET', 'PATCH'].includes(init.method || 'GET')) {
        const one = list.find((r) => r.id === parts[3]);
        if (!one) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
        if (init.method === 'PATCH') Object.assign(one.fields, JSON.parse(init.body).fields);
        return ok(one);
      }
      if ((init.method || 'GET') !== 'GET' || parts.length !== 3) return new Response('{"error":{"type":"INVALID"}}', { status: 422 });
      const f = u.searchParams.get('filterByFormula') || '';
      const ids = [...f.matchAll(/RECORD_ID\(\)='(rec\w+)'/g)].map((match) => match[1]);
      if (ids.length) return ok({ records: list.filter((record) => ids.includes(record.id)) });
      const since = /DATETIME_PARSE\('([^']+)'\)/.exec(f);
      const month = /'YYYY-MM'\)='(\d{4}-\d{2})'/.exec(f);
      const rankPromotion = /\{promotion_event\}='Promoted'/.test(f);
      const sotm = /^\{promotion_event\}='Awarded Student Of Month'$/.test(f);
      return ok({ records: list.filter((r) => (!since || Date.parse(r.createdTime || 0) > Date.parse(since[1])) && (!month || (String(r.fields.fldDemoNIpdalRHky || '').startsWith(month[1]))) && (!rankPromotion || r.fields.fldDemooFaESUbWHQ === 'Promoted') && (!sotm || r.fields.fldDemooFaESUbWHQ === 'Awarded Student Of Month')) });
    }
    // v1.7.0: Students / Classes (read only in the client). v1.7.4: also Enrollments / Historical_Attendances.
    if (parts[2] in readTables) {
      // v1.9.0: GET one record (guardians of a student for Office / Messages).
      if ((init.method || 'GET') === 'GET' && parts.length === 4) {
        const one = readTables[parts[2]].find((r) => r.id === parts[3]);
        return one ? ok(one) : new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
      }
      // v1.9.1 (P2 tests): PATCH one Students record (the client only sends this with MIMA_OFFICE_WRITES=1).
      // v1.14.67: the TEST Action Items table accepts the (server-allowlisted) PATCH, like Airtable: null clears a field
      if (init.method === 'PATCH' && parts.length === 4 && parts[2] === 'tblDemotgRVEbhXac') {
        const one = readTables[parts[2]].find((r) => r.id === parts[3]);
        if (!one) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
        for (const [k, v] of Object.entries(JSON.parse(init.body).fields)) { if (v === null) delete one.fields[k]; else one.fields[k] = v; }
        return ok(one);
      }
      if (init.method === 'PATCH' && parts.length === 4 && parts[2] === 'tblDemoYbCKcAQWGf') {
        const one = readTables[parts[2]].find((r) => r.id === parts[3]);
        if (!one) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
        for (const [k, v] of Object.entries(JSON.parse(init.body).fields)) {
          if (v === null || v === '') delete one.fields[k];
          else one.fields[k] = v;
        }
        return ok(one);
      }
      if ((init.method || 'GET') !== 'GET' || parts.length !== 3) return new Response('{"error":{"type":"INVALID"}}', { status: 422 });
      const list = readTables[parts[2]];
      const f = u.searchParams.get('filterByFormula') || '';
      const ids = [...f.matchAll(/RECORD_ID\(\)='(rec\w+)'/g)].map((m) => m[1]);
      if (ids.length) return ok({ records: list.filter((r) => ids.includes(r.id)) });
      if (parts[2] === 'tblDemouxUHCNlnbX' || parts[2] === 'tblDemopToUGowiRc') return ok({ records: list });
      const q = /FIND\("([^"]*)", LOWER/.exec(f);
      const activeOnly = f.startsWith('AND(');
      return ok({ records: list.filter((r) => (!q || String(r.fields.fldDemoanOklPBrtX).toLowerCase().includes(q[1])) && (!activeOnly || r.fields.fldDemohdbCjvlnYN === 'yes')) });
    }
    if (parts[2] !== cfg.table) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
    // v1.14.5: batch create ({ records: [{ fields }] }, rolling attendance), same store.
    if (init.method === 'POST' && parts.length === 3 && Array.isArray(JSON.parse(init.body).records)) {
      const out = JSON.parse(init.body).records.map((x) => {
        const id = 'recNEW' + String(++created).padStart(11, '0');
        const rec = { id, createdTime: new Date().toISOString(), fields: { ...x.fields } };
        store.set(id, rec);
        return rec;
      });
      return ok({ records: out });
    }
    if (init.method === 'POST' && parts.length === 3) {
      const id = 'recNEW' + String(++created).padStart(11, '0');
      const rec = { id, fields: { ...JSON.parse(init.body).fields } };
      store.set(id, rec);
      return ok(rec);
    }
    if ((init.method || 'GET') === 'GET' && parts.length === 4) {
      const r = store.get(parts[3]);
      return r ? ok(r) : new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
    }
    if ((init.method || 'GET') === 'GET' && parts.length === 3) {
      // v1.14.5: a date RANGE (IS_AFTER(from-1) and IS_BEFORE(to+1)) for the rolling-attendance reads.
      const range = /IS_AFTER\(\{attendance_date\}, '(\d{4}-\d{2}-\d{2})'\), IS_BEFORE\(\{attendance_date\}, '(\d{4}-\d{2}-\d{2})'\)\)$/.exec(u.searchParams.get('filterByFormula') || '');
      if (range) return ok({ records: [...store.values()].filter((r) => { const d = String(r.fields.fldDemoGnUMhzyagw || ''); return d > range[1] && d < range[2]; }) });
      const m = /'(\d{4}-\d{2}-\d{2})'/.exec(u.searchParams.get('filterByFormula') || '');
      return ok({ records: [...store.values()].filter((r) => !m || r.fields.fldDemoGnUMhzyagw === m[1]) });
    }
    if (init.method === 'PATCH' && parts.length === 4) {
      const r = store.get(parts[3]);
      if (!r) return new Response('{"error":{"type":"NOT_FOUND"}}', { status: 404 });
      for (const [k, v] of Object.entries(JSON.parse(init.body).fields)) {
        if (v) r.fields[k] = v;
        else delete r.fields[k];
      }
      return ok(r);
    }
    return new Response('{"error":{"type":"INVALID"}}', { status: 422 });
  }
  return { fetch, calls, store, F };
}
