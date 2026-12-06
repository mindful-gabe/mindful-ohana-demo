// Platform phase 4: per-studio Airtable maps and the request translator.
//
// The server code speaks ONE schema: MiMA's table and field IDs (server/airtableSchema.mjs). Each studio has a map
// (server/studios/<id>.airtable.mjs) with its base per profile and its own ID for every logical table/field name.
// The Airtable client builds every request in the canonical IDs, then translate() rewrites the URL (base is the
// studio's; table; fields[]; field names inside filterByFormula / sort), the JSON body's field keys, and the
// response's field keys back. All safety checks (which tables, which fields may be written) still run on the
// canonical IDs BEFORE translation, so they are identical for every studio.
// MiMA's map is the canonical schema itself: its translator is null and requests are byte-identical (golden-tested).
import MIMA from './studios/mima.airtable.mjs';
import SAMPLE_DOJO from './studios/sample-dojo.airtable.mjs';

export const STUDIO_AIRTABLE = Object.freeze({ mima: MIMA, 'sample-dojo': SAMPLE_DOJO });

export function airtableMapFor(id = 'mima') {
  const m = STUDIO_AIRTABLE[id];
  if (!m) throw new Error(`No Airtable map for studio ${id}`);
  return m;
}

const isId = (prefix, v) => new RegExp(`^${prefix}[A-Za-z0-9]{14}$`).test(String(v));

/** Problems with a studio's map (empty = OK): every MiMA logical name present, well-formed, unique, no MiMA IDs. */
export function validateAirtableMap(m, canon = MIMA) {
  const p = [];
  if (!m || typeof m !== 'object') return ['map missing'];
  if (!m.bases?.test) p.push('bases.test is required (every studio starts on a TEST copy)');
  for (const [name, b] of Object.entries(m.bases || {})) {
    if (!['test', 'production'].includes(name)) p.push(`bases.${name}: only test / production`);
    if (!isId('app', b?.baseId)) p.push(`bases.${name}: bad base id`);
  }
  if (m.mock && m.bases?.production) p.push('a mock studio has no production base');
  const mimaBases = Object.values(canon.bases).map((b) => b.baseId);
  const mimaTables = new Set(Object.values(canon.tables));
  const mimaFields = new Set(Object.values(canon.fields));
  const own = m.studioId !== canon.studioId;
  for (const k of Object.keys(canon.tables)) if (!isId('tbl', m.tables?.[k])) p.push(`tables.${k}: missing or bad id`);
  for (const k of Object.keys(canon.fields)) if (!isId('fld', m.fields?.[k])) p.push(`fields.${k}: missing or bad id`);
  for (const k of Object.keys(m.fields || {})) if (!(k in canon.fields)) p.push(`fields.${k}: not a known logical name`);
  if (own) {
    for (const b of Object.values(m.bases || {})) if (mimaBases.includes(b.baseId)) p.push('uses a MiMA base id');
    for (const [k, v] of Object.entries(m.tables || {})) if (mimaTables.has(v)) p.push(`tables.${k}: MiMA table id`);
    for (const [k, v] of Object.entries(m.fields || {})) if (mimaFields.has(v)) p.push(`fields.${k}: MiMA field id`);
  }
  const vals = Object.values(m.fields || {});
  if (new Set(vals).size !== vals.length) p.push('field ids must be unique');
  for (const [a, b] of Object.entries(m.fieldNames || {})) if (!/^[A-Za-z0-9_ ?]+$/.test(a) || !/^[A-Za-z0-9_ ?]+$/.test(b)) p.push(`fieldNames.${a}: letters, digits, _ space ? only`);
  return p;
}

/** null for the canonical studio (MiMA): nothing is rewritten. */
export function createTranslator(m, canon = MIMA) {
  if (!m || m === canon || m.studioId === canon.studioId) return null;
  const problems = validateAirtableMap(m, canon);
  if (problems.length) throw new Error(`Airtable map for ${m.studioId} is invalid: ${problems[0]}`);
  const tbl = new Map(Object.entries(canon.tables).map(([k, id]) => [id, m.tables[k]]));
  const fwd = new Map(Object.entries(canon.fields).map(([k, id]) => [id, m.fields[k]]));
  const back = new Map([...fwd].map(([a, b]) => [b, a]));
  const names = Object.entries(m.fieldNames || {});
  const fid = (id) => fwd.get(id) ?? id;
  const formula = (f) => {
    let out = String(f).replace(/\bfld[A-Za-z0-9]{14}\b/g, fid);
    for (const [a, b] of names) out = out.split(`{${a}}`).join(`{${b}}`);
    return out;
  };
  const keys = (obj, map) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [map.get(k) ?? k, v])) : obj);
  const backRecord = (r) => (r && typeof r === 'object' && r.fields ? { ...r, fields: keys(r.fields, back) } : r);
  return {
    table: (id) => tbl.get(id) ?? id,
    field: fid,
    /** "?filterByFormula=…&fields[]=fld…&sort[0][field]=student" or "/rec…?…" (record path kept). */
    pathAndQuery(pq) {
      const i = pq.indexOf('?');
      if (i < 0) return pq;
      const qs = new URLSearchParams(pq.slice(i + 1));
      const out = new URLSearchParams();
      for (const [k, v] of qs) {
        if (k === 'fields[]') out.append(k, fid(v));
        else if (k === 'filterByFormula') out.append(k, formula(v));
        else if (/^sort\[\d+\]\[field\]$/.test(k)) out.append(k, fid((m.fieldNames || {})[v] ?? v));
        else out.append(k, v);
      }
      return `${pq.slice(0, i)}?${out}`;
    },
    body(b) {
      if (!b || typeof b !== 'object') return b;
      const o = { ...b };
      if (o.fields) o.fields = keys(o.fields, fwd);
      if (Array.isArray(o.records)) o.records = o.records.map((r) => ({ ...r, fields: keys(r.fields, fwd) }));
      return o;
    },
    response(j) {
      if (!j || typeof j !== 'object') return j;
      if (Array.isArray(j.records)) return { ...j, records: j.records.map(backRecord) };
      return backRecord(j);
    },
  };
}
