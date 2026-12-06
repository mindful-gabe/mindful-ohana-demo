// Runs a paste-ready Airtable automation script (airtable/rolling/*.js) against an in-memory fake base, for tests and dry runs.
// tables: { [tableId]: { fields: [{ id, name?, options?, isComputed? }], records: [{ id, cells: { fieldId: value } }], views?: { [name]: recordIds[] } } }
// Every write is recorded in `writes` (the fake base never touches Airtable).
export function fakeBase(id, tables) {
  const writes = [];
  let n = 0;
  const rec = (r) => ({ id: r.id, getCellValue: (f) => r.cells[f] ?? null, getCellValueAsString: (f) => { const v = r.cells[f]; return v == null ? '' : typeof v === 'object' ? (v.name ?? JSON.stringify(v)) : String(v); } });
  const table = (tid) => {
    const t = tables[tid];
    if (!t) throw new Error(`no table ${tid}`);
    const select = (list) => async (opts = {}) => ({ records: list().filter((r) => !opts.recordIds || opts.recordIds.includes(r.id)).map(rec) });
    return {
      id: tid, fields: t.fields,
      getField: (f) => { const x = t.fields.find((y) => y.id === f || y.name === f); if (!x) throw new Error(`no field ${f}`); return x; },
      getView: (name) => { const v = t.views?.[name]; if (!v) throw new Error(`no view ${name}`); return { selectRecordsAsync: select(() => t.records.filter((r) => v.includes(r.id))) }; },
      selectRecordsAsync: select(() => t.records),
      createRecordsAsync: async (list) => {
        if (list.length > 50) throw new Error('max 50 per call');
        const out = list.map((x) => { const nid = `recFAKE${String(++n).padStart(10, '0')}`; t.records.push({ id: nid, cells: x.fields }); return nid; });
        writes.push({ op: 'create', table: tid, count: list.length, fields: list.map((x) => x.fields) });
        return out;
      },
      deleteRecordsAsync: async (idsList) => {
        if (idsList.length > 50) throw new Error('max 50 per call');
        t.records = t.records.filter((r) => !idsList.includes(r.id));
        writes.push({ op: 'delete', table: tid, ids: idsList });
      },
      updateRecordsAsync: async (list) => {
        if (list.length > 50) throw new Error('max 50 per call');
        for (const u of list) { const r = t.records.find((x) => x.id === u.id); if (!r) throw new Error(`no record ${u.id}`); Object.assign(r.cells, u.fields); }
        writes.push({ op: 'update', table: tid, records: list.map((u) => ({ id: u.id, fields: u.fields })) });
      },
    };
  };
  const named = (x) => Object.keys(tables).find((k) => k === x || tables[k].name === x) ?? x;
  return { base: { id, getTable: (x) => table(named(x)) }, writes };
}

export async function runScript(src, { base, nowMs }) {
  const outputs = {};
  const logs = [];
  const body = src.replace(/await main\(Date\.now\(\)\);\s*$/, `return await main(${Number(nowMs)});`);
  if (body === src) throw new Error('script must end with await main(Date.now());');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const fn = new AsyncFunction('base', 'input', 'output', 'console', body);
  const result = await fn(base, { config: () => ({}) }, { set: (k, v) => { outputs[k] = v; } }, { log: (...a) => logs.push(a.join(' ')), warn: () => {}, error: () => {}, info: () => {} });
  return { result, outputs, logs };
}
