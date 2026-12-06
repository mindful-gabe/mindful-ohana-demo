// Rolling 3-week attendance as Airtable automations (Gabe, 21 Nov 2026): the two paste-ready scripts in airtable/rolling,
// run against an in-memory fake base with MADE-UP students. Nothing here talks to Airtable.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs helper
import { fakeBase, runScript } from '../scripts/airtable-script-runner.mjs';
// @ts-expect-error plain .mjs helper
import { buildRolling } from '../scripts/build-airtable-rolling.mjs';

const root = join(__dirname, '..');
const script = (n: string) => readFileSync(join(root, 'airtable/rolling', `${n}.js`), 'utf8');
const SAT = Date.parse('2026-11-21T22:00:00Z'); // Saturday 21 Nov, noon HST
const SUN_NIGHT = Date.parse('2026-11-23T05:00:00Z'); // Sunday 22 Nov, 7 PM HST
const CA = 'tblDemoBtlcYXsjdg', ENR = 'tblDemouxUHCNlnbX', CLS = 'tblDemoSCRuFZWgTH';
const D = "Absent (or Class Hasn't Happened Yet)";
const DETAILS = ['Regular', 'Coach', 'Trial', 'Make Up', 'Drop In', 'New To Class', 'Recently Withdrawn (Switched/Cancelled)', 'Enrolled! - Paused'];
const enr = (id: string, s: string, c: string, extra: Record<string, unknown> = {}) => ({ id, cells: { fldDemoTYEQJkdOCx: [{ id: s }], fldDemoeFWHxbNLBq: [{ id: c }], fldDemoObdSmDCnBt: { name: 'Regular' }, ...extra } });
const row = (id: string, s: string, c: string, date: string, extra: Record<string, unknown> = {}) => ({ id, cells: { fldDemoNGvSZjUkeG: [{ id: s }], fldDemovHFTpZsbKZ: [{ id: c }], fldDemoGnUMhzyagw: date, fldDemorSfWeITcDx: { name: 'Regular' }, fldDemoDlyHcBZZkA: { name: D }, ...extra } });
// NO-GO fix 4: a row with no enrollment link is protected, so 'stale' test rows link to an enrollment that left the view.
const STALE = { fldDemokhjzjzRaPH: [{ id: 'recEnrOLD000000001' }] };

const TAG_FIELDS = [{ id: 'fldDemoZHoykdiCNX', type: 'checkbox' }, { id: 'fldDemoWghZbGORvd', type: 'date' }, { id: 'fldDemoVuAQgtIQHb', type: 'singleLineText' }];
function world(rows: ReturnType<typeof row>[] = [], baseId = 'appDemoQQnVtsJJwI', caFields: { id: string; type?: string }[] = TAG_FIELDS) {
  const enrollments = [
    enr('recEnrA00000000001', 'recStudentA0000001', 'recClassMon0000001'), // Monday
    enr('recEnrB00000000001', 'recStudentB0000001', 'recClassThu0000001'), // Thursday (Thanksgiving week)
    enr('recEnrC00000000001', 'recStudentC0000001', 'recClassMon0000001', { fldDemomgEDiquecf: '2026-12-01' }), // starts Dec 1
    enr('recEnrD00000000001', 'recStudentD0000001', 'recClassMon0000001', { fldDemoJDzLfbHsfn: '2026-11-30' }), // last day Nov 30
    enr('recEnrE00000000001', 'recStudentE0000001', 'recClassMon0000001', { fldDemoObdSmDCnBt: { name: 'Coach' } }),
  ];
  return fakeBase(baseId, {
    [CA]: { fields: [{ id: 'fldDemorSfWeITcDx', options: { choices: DETAILS.map((name) => ({ name })) } }, { id: 'fldDemoGnUMhzyagw' }, { id: 'fldDemoDlyHcBZZkA' }, ...caFields], records: rows },
    [ENR]: { fields: [], records: enrollments, views: { Generate_Attendance_For_All_Days: enrollments.map((e) => e.id) } },
    [CLS]: { fields: [], records: [{ id: 'recClassMon0000001', cells: { fldDemogACBpmIYPe: { name: 'Monday' } } }, { id: 'recClassThu0000001', cells: { fldDemogACBpmIYPe: { name: 'Thursday' } } }] },
  });
}

describe('rolling attendance automation scripts', () => {
  it('the paste-ready files are up to date with src and share one identical core', () => {
    for (const n of ['generate', 'cleanup']) expect(script(n)).toContain(buildRolling(n));
    const core = readFileSync(join(root, 'airtable/rolling/src/core.js'), 'utf8');
    expect(script('generate')).toContain(core);
    expect(script('cleanup')).toContain(core);
  });

  it('both scripts ship OFF: DRY_RUN true, cleanup has no OK string, and neither writes attendance_code', () => {
    for (const n of ['generate', 'cleanup']) {
      expect(script(n)).toMatch(/^const DRY_RUN = true;$/m);
      expect(script(n)).not.toMatch(/\[ATTENDANCE_CODE\]\s*:/);
      expect(script(n)).not.toMatch(/\bfetch\(/);
    }
    expect(script('cleanup')).toMatch(/^const LIVE_TAGS_OK = '';/m);
    // v1.14.18: soft delete. No script can delete a row.
    for (const n of ['generate', 'cleanup', 'cleanup-dryrun']) expect(script(n)).not.toMatch(/deleteRecords?Async/);
  });

  it('generate dry run: next Monday + 3 weeks, closures, first/last day, dedupe against existing rows, zero writes', async () => {
    const existing = [row('recExisting0000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-30', { fldDemorSfWeITcDx: { name: 'Make Up' } })];
    const { base, writes } = world(existing);
    const { result, outputs } = await runScript(script('generate'), { base, nowMs: SAT });
    expect(result.window).toBe('2026-11-23..2026-12-13');
    expect(result.closedDates).toEqual(['2026-11-26']);
    // A: 3 Mondays - 1 existing = 2; B: 3 Thursdays - Thanksgiving = 2; C: Dec 7 only (Nov 23/30 before first day) = 1;
    // D: Nov 23 + Nov 30 = 2 (Dec 7 after last day); E (coach): 3.
    expect(result.toCreate).toBe(10);
    expect(result).toMatchObject({ exists: 1, closed: 1, beforeFirstDay: 2, afterLastDay: 1, problems: 0 });
    expect(outputs).toMatchObject({ dryRun: true, toCreate: 10, created: 0 });
    expect(writes).toEqual([]);
  });

  it('generate live (DRY_RUN flipped in a copy): creates only allowed fields, never attendance_code, and a re-run creates nothing', async () => {
    const live = script('generate').replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;');
    const { base, writes } = world();
    const first = await runScript(live, { base, nowMs: SAT });
    expect(first.result.created).toBe(11);
    const fields = writes.flatMap((w: { fields: Record<string, unknown>[] }) => w.fields);
    const allowed = new Set(['fldDemoNGvSZjUkeG', 'fldDemovHFTpZsbKZ', 'fldDemokhjzjzRaPH', 'fldDemoGnUMhzyagw', 'fldDemorSfWeITcDx', 'fldDemoOVjEmmxjmG', 'fldDemoUgJECQnmHI', 'fldDemoZCBbKMZFjk', 'fldDemoEhFWQwRpqt']);
    for (const f of fields) for (const k of Object.keys(f)) expect(allowed.has(k)).toBe(true);
    expect(fields.some((f: Record<string, unknown>) => 'fldDemoDlyHcBZZkA' in f)).toBe(false);
    expect(fields.find((f: Record<string, { name?: string }>) => f.fldDemoGnUMhzyagw as unknown === '2026-12-07')?.fldDemoOVjEmmxjmG).toEqual({ name: 'WEEK 3' });
    const again = await runScript(live, { base, nowMs: SAT });
    expect(again.result.created).toBe(0);
    expect(again.result.exists).toBe(11);
  });

  it('cleanup dry run: counts only; protected rows (Gabe rule) are kept; today and the past are never candidates', async () => {
    const rows = [
      row('recPlain0000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-23', STALE),
      row('recWithdrawn000001', 'recStudentX0000001', 'recClassMon0000001', '2026-11-30', { fldDemorSfWeITcDx: { name: 'Recently Withdrawn (Switched/Cancelled)' } }),
      row('recTrial0000000001', 'recStudentT0000001', 'recClassMon0000001', '2026-11-30', { fldDemorSfWeITcDx: { name: 'Trial' } }),
      row('recDropIn000000001', 'recStudentQ0000001', 'recClassMon0000001', '2026-11-30', { fldDemorSfWeITcDx: { name: 'Drop In' } }),
      row('recMakeUp000000001', 'recStudentM0000001', 'recClassMon0000001', '2026-12-07', { fldDemorSfWeITcDx: { name: 'Make Up' } }),
      row('recAbsence00000001', 'recStudentB0000001', 'recClassThu0000001', '2026-12-03', { fldDemoXafdymnevW: { name: 'Low-Concern Absence' } }),
      row('recWhyAbsent000001', 'recStudentB0000001', 'recClassThu0000001', '2026-12-10', { fldDemoDlyHcBZZkA: { name: 'record: why absent?' } }),
      row('recPresent00000001', 'recStudentC0000001', 'recClassMon0000001', '2026-12-07', { fldDemoRJZCnyniBR: true }),
      row('recNote00000000001', 'recStudentD0000001', 'recClassMon0000001', '2026-11-23', { fldDemoGjgsXRgsSf: 'coming late' }),
      row('recNewToClass00001', 'recStudentN0000001', 'recClassMon0000001', '2026-11-23', { fldDemorSfWeITcDx: { name: 'New To Class' } }),
      row('recToday0000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-22'),
      row('recPast00000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-16'),
      row('recTooFar000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-12-14'),
    ];
    const { base, writes } = world(rows);
    const { result } = await runScript(script('cleanup'), { base, nowMs: SUN_NIGHT });
    expect(result.window).toBe('2026-11-23..2026-12-13');
    expect(result.inWindow).toBe(10);
    expect(result.wouldTag).toBe(2); // the plain row + the Recently Withdrawn row
    expect(result.keptProtected).toBe(8);
    expect(result.tagged).toBe(0);
    expect(writes).toEqual([]);
  });

  it('cleanup refuses live tagging without the written OK, even with DRY_RUN off', async () => {
    const live = script('cleanup').replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;');
    const { base, writes } = world([row('recPlain0000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-23', STALE)]);
    await expect(runScript(live, { base, nowMs: SUN_NIGHT })).rejects.toThrow(/LIVE_TAGS_OK/);
    expect(writes).toEqual([]);
  });

  it('v1.14.18 cleanup live path (both switches set in a copy, LIVE-shaped base): TAGS rows, never deletes, never untags', async () => {
    const live = script('cleanup').replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;').replace(/^const LIVE_TAGS_OK = '';/m, "const LIVE_TAGS_OK = 'Live tagging approved 2026-11-22';");
    const { base, writes } = world([
      row('recPlain0000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-23', STALE),
      row('recTrial0000000001', 'recStudentT0000001', 'recClassMon0000001', '2026-11-30', { fldDemorSfWeITcDx: { name: 'Trial' } }),
      row('recOldTag000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-30', { fldDemoZHoykdiCNX: true, fldDemoWghZbGORvd: '2026-11-15', fldDemoVuAQgtIQHb: 'clean-old' }),
    ], 'appDemohSDeqkOvhL');
    const { result } = await runScript(live, { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ tagged: 1, wouldTag: 1, alreadyTagged: 1, keptProtected: 1 });
    expect(writes).toEqual([{ op: 'update', table: CA, records: [{ id: 'recPlain0000000001', fields: { fldDemoZHoykdiCNX: true, fldDemoWghZbGORvd: '2026-11-22', fldDemoVuAQgtIQHb: result.runId } }] }]);
    // the earlier tag is left exactly as it was (no auto-untag), and nothing was unlinked or deleted
    expect(writes.some((w: { op: string }) => w.op === 'delete')).toBe(false);
  });

  it('NO-GO fix 2: an unknown base (e.g. the retired TEST base appDemoXfbXttQwuX) stops BOTH scripts, even in a dry run', async () => {
    const { base, writes } = world([row('recPlain0000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-23', STALE)], 'appDemoXfbXttQwuX');
    await expect(runScript(script('cleanup'), { base, nowMs: SUN_NIGHT })).rejects.toThrow(/Stopped: unknown base appDemoXfbXttQwuX/);
    await expect(runScript(script('cleanup-dryrun'), { base, nowMs: SUN_NIGHT })).rejects.toThrow(/unknown base/);
    await expect(runScript(script('generate'), { base, nowMs: SAT })).rejects.toThrow(/unknown base/);
    expect(writes).toEqual([]);
  });

  it('v1.14.18 generate: a tagged row counts as not there, so a fresh row is planned for that slot', async () => {
    const tagged = [row('recTagged000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-30', { fldDemoZHoykdiCNX: true })];
    const { base } = world(tagged, 'appDemohSDeqkOvhL');
    const { result } = await runScript(script('generate'), { base, nowMs: SAT });
    expect(result.taggedIgnored).toBe(1);
    expect(result.exists).toBe(0);
    expect(result.toCreate).toBe(11); // the same plan as with no rows at all
  });
});

describe('Pause and closure rules', () => {
  // Levi-style pause: last class before the pause Mon 16 Nov, back Mon 7 Dec.
  const pausedWorld = (cells: Record<string, unknown>) => {
    const e = { id: 'recEnrP00000000001', cells: { fldDemoTYEQJkdOCx: [{ id: 'recStudentP0000001' }], fldDemoeFWHxbNLBq: [{ id: 'recClassMon0000001' }], fldDemoObdSmDCnBt: { name: 'Enrolled! - Paused' }, fldDemoqJSITiVjfF: { name: 'Enrolled! - Paused' }, fldDemoMheMJTuzWi: 'enrollment note', ...cells } };
    return fakeBase('appDemoQQnVtsJJwI', {
      [CA]: { fields: [{ id: 'fldDemorSfWeITcDx', options: { choices: DETAILS.map((name) => ({ name })) } }], records: [] },
      [ENR]: { fields: [], records: [e], views: { Generate_Attendance_For_All_Days: [e.id] } },
      [CLS]: { fields: [], records: [{ id: 'recClassMon0000001', cells: { fldDemogACBpmIYPe: { name: 'Monday' } } }] },
    });
  };
  const live = () => script('generate').replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;');
  it('skips dates after pause_starts_after and strictly before pause_ends (11/23, 11/30 skipped; 12/7 created)', async () => {
    const { base, writes } = pausedWorld({ fldDemotrdkuiZBlE: '2026-11-16', fldDemoZTTxioMuvD: '2026-12-07' });
    const { result, logs } = await runScript(live(), { base, nowMs: SAT });
    expect(result.paused).toBe(2);
    const dates = writes.flatMap((w: { fields: Record<string, unknown>[] }) => w.fields.map((f) => f.fldDemoGnUMhzyagw));
    expect(dates).toEqual(['2026-12-07']);
    expect(logs.join('\n')).toMatch(/Paused enrollments: .*skipped 2026-11-23, 2026-11-30/);
  });
  it('only pause_ends + status Enrolled! - Paused: dates before pause_ends are skipped', async () => {
    const { base } = pausedWorld({ fldDemoZTTxioMuvD: '2026-12-07' });
    const { result } = await runScript(script('generate'), { base, nowMs: SAT });
    expect(result).toMatchObject({ toCreate: 1, paused: 2 });
  });
  it('never writes notes_about_enrollment or present_yes_no, and warns that closures are not configured', async () => {
    const { base, writes } = pausedWorld({});
    const { logs } = await runScript(live(), { base, nowMs: SAT });
    const keys = new Set(writes.flatMap((w: { fields: Record<string, unknown>[] }) => w.fields.flatMap((f) => Object.keys(f))));
    expect(keys.has('fldDemoZCBbKMZFjk')).toBe(false);
    expect(keys.has('fldDemoRJZCnyniBR')).toBe(false);
    expect(keys.has('fldDemoDlyHcBZZkA')).toBe(false);
    expect(logs.join('\n')).toMatch(/WARNING: closures not configured.*Closed in this window: 2026-11-26/);
  });
});

describe('P-iPad-292: the CLEANUP built in Airtable for review cannot delete', () => {
  it('cleanup-dryrun.js is up to date, has no write call at all, and writes nothing even with DRY_RUN flipped', async () => {
    // @ts-expect-error plain .mjs helper
    const { buildCleanupDryRunOnly } = await import('../scripts/build-airtable-rolling.mjs');
    const src = script('cleanup-dryrun');
    expect(src).toContain(buildCleanupDryRunOnly());
    expect(src).not.toMatch(/deleteRecords?Async|createRecords?Async|updateRecords?Async|fetch\(/);
    const flipped = src.replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;');
    const { base, writes } = world([row('recPlain0000000001', 'recStudentA0000001', 'recClassMon0000001', '2026-11-23', STALE)]);
    const { result } = await runScript(flipped, { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ wouldTag: 1, tagged: 0 });
    expect(writes).toEqual([]);
  });
});

describe('P-iPad-292 GO tweak', () => {
  it('both generators tag record_created_by with "rolling 3-week generator" (the undo view filters on it)', async () => {
    expect(script('generate')).toMatch(/^const CREATED_BY = '[^']*rolling 3-week generator[^']*';$/m);
    // @ts-expect-error plain .mjs
    const { CREATED_BY } = await import('../server/rollingAttendance.mjs');
    expect(CREATED_BY).toContain('rolling 3-week generator');
  });
});

// Soft-delete cleanup rules.
describe('soft-delete revision 2: CLEANUP keeps rows GENERATE would re-create unchanged; only stale rows are tagged', () => {
  const LIVE_BASE = 'appDemohSDeqkOvhL';
  const ENR_A = 'fldDemokhjzjzRaPH';
  const liveCleanup = (src = script('cleanup')) => src.replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;').replace(/^const LIVE_TAGS_OK = '';/m, "const LIVE_TAGS_OK = 'Live tagging approved 2026-11-22';");
  const liveGenerate = () => script('generate').replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;');
  // A generated row exactly as GENERATE would make it for enrollment A (Monday, Regular).
  const genA = (id: string, date: string, extra: Record<string, unknown> = {}) => row(id, 'recStudentA0000001', 'recClassMon0000001', date, { [ENR_A]: [{ id: 'recEnrA00000000001' }], ...extra });
  const mixed = () => [
    genA('recSameA1123000001', '2026-11-23'), // unchanged -> kept
    genA('recSameA1130000001', '2026-11-30'), // unchanged -> kept
    genA('recDupA11300000001', '2026-11-30'), // second row on the same slot -> duplicate, tagged
    genA('recSameA1207000001', '2026-12-07', { fldDemorSfWeITcDx: { name: 'Coach' } }), // detail differs from the enrollment -> tagged
    row('recGoneX0000000001', 'recStudentX0000001', 'recClassMon0000001', '2026-11-23', { [ENR_A]: [{ id: 'recEnrX00000000001' }] }), // left: not in plan
    row('recThanks000000001', 'recStudentB0000001', 'recClassThu0000001', '2026-11-26', { [ENR_A]: [{ id: 'recEnrB00000000001' }] }), // closed day
    row('recMakeUpE00000001', 'recStudentE0000001', 'recClassMon0000001', '2026-11-23', { fldDemorSfWeITcDx: { name: 'Make Up' } }), // protected
    row('recPlainE000000001', 'recStudentE0000001', 'recClassMon0000001', '2026-11-23', { [ENR_A]: [{ id: 'recEnrE00000000001' }], fldDemorSfWeITcDx: { name: 'Coach' } }), // same slot as the Make Up -> duplicate
  ];

  it('dry run: counts the reasons and writes nothing', async () => {
    const { base, writes } = world(mixed(), LIVE_BASE);
    const { result } = await runScript(script('cleanup'), { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ keepUnchanged: true, inWindow: 8, keptProtected: 1, keptUnchanged: 2, wouldTag: 5, tagged: 0 });
    expect(result.tagWhy).toEqual({ 'duplicate of a kept row': 2, 'changed: detail': 1, 'not in plan': 2 });
    expect(writes).toEqual([]);
  });

  it('live: tags only the stale rows; then GENERATE fills exactly the gaps, one untagged row per slot', async () => {
    const { base, writes } = world(mixed(), LIVE_BASE);
    const clean = await runScript(liveCleanup(), { base, nowMs: SUN_NIGHT });
    expect(clean.result.tagged).toBe(5);
    const tagged = writes.flatMap((w: { records?: { id: string }[] }) => (w.records || []).map((r) => r.id)).sort();
    expect(tagged).toEqual(['recDupA11300000001', 'recGoneX0000000001', 'recPlainE000000001', 'recSameA1207000001', 'recThanks000000001']);
    const gen = await runScript(liveGenerate(), { base, nowMs: SUN_NIGHT });
    // plan = 11 slots; kept rows hold A 11/23, A 11/30 and E 11/23 (the Make Up), so 8 are created; A 12/7 comes back as Regular
    expect(gen.result).toMatchObject({ created: 8, exists: 3, taggedIgnored: 5 });
    const created = writes.filter((w: { op: string }) => w.op === 'create').flatMap((w: { fields: Record<string, unknown>[] }) => w.fields);
    expect(created.find((f: Record<string, unknown>) => f.fldDemoGnUMhzyagw === '2026-12-07' && JSON.stringify(f.fldDemoNGvSZjUkeG).includes('recStudentA'))?.fldDemorSfWeITcDx).toEqual({ name: 'Regular' });
    expect(writes.some((w: { op: string }) => w.op === 'delete')).toBe(false);
  });

  it('end state is the same slots as "tag every unprotected row" (KEEP_UNCHANGED = false), with far fewer writes', async () => {
    const slotsAfter = async (keep: boolean) => {
      const src = keep ? script('cleanup') : script('cleanup').replace(/^const KEEP_UNCHANGED = true;/m, 'const KEEP_UNCHANGED = false;');
      const w = world(mixed(), LIVE_BASE);
      await runScript(liveCleanup(src), { base: w.base, nowMs: SUN_NIGHT });
      await runScript(liveGenerate(), { base: w.base, nowMs: SUN_NIGHT });
      const all = (await w.base.getTable(CA).selectRecordsAsync()).records.filter((r: { getCellValue: (f: string) => unknown }) => r.getCellValue('fldDemoZHoykdiCNX') !== true);
      const slots = all.map((r: { getCellValue: (f: string) => unknown }) => [(r.getCellValue('fldDemoNGvSZjUkeG') as { id: string }[])[0].id, (r.getCellValue('fldDemovHFTpZsbKZ') as { id: string }[])[0].id, r.getCellValue('fldDemoGnUMhzyagw'), (r.getCellValue('fldDemorSfWeITcDx') as { name: string }).name].join('|')).sort();
      const writesCount = w.writes.reduce((n: number, x: { records?: unknown[]; count?: number }) => n + (x.records?.length ?? x.count ?? 0), 0);
      return { slots, writesCount };
    };
    const keep = await slotsAfter(true);
    const all = await slotsAfter(false);
    expect(keep.slots).toEqual(all.slots);
    expect(new Set(keep.slots).size).toBe(keep.slots.length); // no slot twice
    expect(keep.writesCount).toBeLessThan(all.writesCount);
  });

  it('R2: the protected_keep_on_sunday_clear formula can only add protection, and disagreements are reported', async () => {
    const rows = [
      row('recFormulaKeep0001', 'recStudentX0000001', 'recClassMon0000001', '2026-11-23', { ...STALE, fldDemoLNqCAbFPfl: 1 }), // stale, but the formula keeps it
      row('recScriptKeep00001', 'recStudentT0000001', 'recClassMon0000001', '2026-11-30', { fldDemorSfWeITcDx: { name: 'Trial' }, fldDemoLNqCAbFPfl: 0 }), // script keeps
    ];
    const { base, writes } = world(rows, LIVE_BASE);
    const { result, logs } = await runScript(liveCleanup(), { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ wouldTag: 0, tagged: 0, keptProtected: 2, formulaDisagrees: 2 });
    expect(result.kept).toMatchObject({ 'protected formula': 1, 'detail Trial': 1 });
    expect(logs.join('\n')).toMatch(/recFormulaKeep0001: formula keeps/);
    expect(writes).toEqual([]);
  });

  it('R3: stops before any write when a tag field has an unexpected type', async () => {
    const odd = [TAG_FIELDS[0], { id: 'fldDemoWghZbGORvd', type: 'singleLineText' }, TAG_FIELDS[2]];
    const { base, writes } = world([row('recGoneX0000000001', 'recStudentX0000001', 'recClassMon0000001', '2026-11-23', STALE)], LIVE_BASE, odd);
    await expect(runScript(liveCleanup(), { base, nowMs: SUN_NIGHT })).rejects.toThrow(/fldDemoWghZbGORvd is singleLineText, expected date/);
    expect(writes).toEqual([]);
  });

  it('R3: a row marked Present between the first read and the write is not tagged', async () => {
    const w = world([row('recGoneX0000000001', 'recStudentX0000001', 'recClassMon0000001', '2026-11-23', STALE), row('recGoneY0000000001', 'recStudentY0000001', 'recClassMon0000001', '2026-11-30', STALE)], LIVE_BASE);
    const realGet = w.base.getTable;
    w.base.getTable = (x: string) => {
      const t = realGet(x);
      if (t.id !== CA) return t;
      const sel = t.selectRecordsAsync;
      return { ...t, selectRecordsAsync: async (o: { recordIds?: string[] } = {}) => {
        if (o.recordIds) await realGet(CA).updateRecordsAsync([{ id: 'recGoneX0000000001', fields: { fldDemoRJZCnyniBR: true } }]); // a coach marks it
        return sel(o);
      } };
    };
    const { result } = await runScript(liveCleanup(), { base: w.base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ wouldTag: 2, tagged: 1, skippedOnRecheck: 1 });
    const tagWrites = w.writes.filter((x: { records?: { fields: Record<string, unknown> }[] }) => x.records?.some((r) => 'fldDemoZHoykdiCNX' in r.fields));
    expect(tagWrites.flatMap((x: { records: { id: string }[] }) => x.records.map((r) => r.id))).toEqual(['recGoneY0000000001']);
  });

  it('reports how many tagged rows the table holds (removal needs its own GO) and warns past the limit', async () => {
    const old = Array.from({ length: 3 }, (_, i) => row(`recDemolfizMqMLjr${i}`, 'recStudentX0000001', 'recClassMon0000001', '2026-11-09', { fldDemoZHoykdiCNX: true }));
    const { base } = world(old, LIVE_BASE);
    const { result, logs } = await runScript(script('cleanup').replace(/^const TAGGED_TOTAL_WARN = \d+;/m, 'const TAGGED_TOTAL_WARN = 2;'), { base, nowMs: SUN_NIGHT });
    expect(result.taggedTotal).toBe(3);
    expect(logs.join('\n')).toMatch(/WARNING: 3 tagged rows in the table/);
  });

  it('CLOSED_DATES is in both scripts (same text needed), and the review build keeps KEEP_UNCHANGED but has no write call', () => {
    expect(script('cleanup')).toMatch(/^const CLOSED_DATES = '';/m);
    expect(script('generate')).toMatch(/^const CLOSED_DATES = '';/m);
    expect(script('cleanup-dryrun')).toMatch(/^const KEEP_UNCHANGED = true;/m);
    expect(script('cleanup-dryrun')).not.toMatch(/updateRecordsAsync|createRecordsAsync|deleteRecordsAsync/);
  });
});

// Cleanup guards with a fake base and made-up records.
describe('Cleanup guards and shared rules', () => {
  const TEST_BASE = 'appDemoQQnVtsJJwI';
  const LIVE_BASE = 'appDemohSDeqkOvhL';
  const ENRF = 'fldDemokhjzjzRaPH';
  const live = (src: string) => src.replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;').replace(/^const LIVE_TAGS_OK = '';/m, "const LIVE_TAGS_OK = 'Live tagging approved 2026-11-22';");
  type Enr = { id: string; cells: Record<string, unknown> };
  const mon = 'recClassMon0000001';
  const mkEnr = (id: string, student: string, extra: Record<string, unknown> = {}): Enr => ({ id, cells: { fldDemoTYEQJkdOCx: [{ id: student }], fldDemoeFWHxbNLBq: [{ id: mon }], fldDemoObdSmDCnBt: { name: 'Regular' }, ...extra } });
  const custom = (enrollments: Enr[], rows: ReturnType<typeof row>[], baseId = TEST_BASE) => fakeBase(baseId, {
    [CA]: { fields: [{ id: 'fldDemorSfWeITcDx', options: { choices: DETAILS.map((name) => ({ name })) } }, ...TAG_FIELDS], records: rows },
    [ENR]: { fields: [], records: enrollments, views: { Generate_Attendance_For_All_Days: enrollments.map((e) => e.id) } },
    [CLS]: { fields: [], records: [{ id: mon, cells: { fldDemogACBpmIYPe: { name: 'Monday' } } }, { id: 'recClassNoDay00001', cells: {} }] },
  });
  const stale = (id: string, student: string, date: string, extra: Record<string, unknown> = {}) => row(id, student, mon, date, { [ENRF]: [{ id: 'recEnrOLD000000001' }], ...extra });

  it('fix 2: TEST (appDemoQQnVtsJJwI) has the tag fields and the protect formula; it can tag in a live copy', async () => {
    for (const n of ['generate', 'cleanup', 'cleanup-dryrun']) {
      expect(script(n)).toMatch(/appDemoQQnVtsJJwI: \{ flag: 'fldDemoZHoykdiCNX', on: 'fldDemoWghZbGORvd', run: 'fldDemoVuAQgtIQHb' \}/);
      expect(script(n)).toMatch(/const PROTECT_FORMULA = \{ appDemohSDeqkOvhL: 'fldDemoLNqCAbFPfl', appDemoQQnVtsJJwI: 'fldDemoLNqCAbFPfl' \};/);
    }
    const { base, writes } = custom([mkEnr('recEnrA00000000001', 'recStudentA0000001')], [stale('recStale0000000001', 'recStudentX0000001', '2026-11-23')]);
    const { result } = await runScript(live(script('cleanup')), { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ tagged: 1 });
    expect(writes).toHaveLength(1);
  });

  it('fix 3: an EMPTY plan stops the run (dry run too) before anything is tagged', async () => {
    const { base, writes } = custom([], [stale('recStale0000000001', 'recStudentX0000001', '2026-11-23')]);
    await expect(runScript(script('cleanup'), { base, nowMs: SUN_NIGHT })).rejects.toThrow(/Stopped \(nothing tagged\): the plan is empty/);
    await expect(runScript(live(script('cleanup')), { base, nowMs: SUN_NIGHT })).rejects.toThrow(/the plan is empty/);
    expect(writes).toEqual([]);
  });

  it('fix 3: more than 3 enrollments with planning problems stop the run; up to 3 do not', async () => {
    const bad = (i: number) => ({ id: `recDemonfXvlKlEdR${i}`, cells: { fldDemoTYEQJkdOCx: [{ id: `recDemorxhuOdtTWB${i}` }], fldDemoeFWHxbNLBq: [{ id: 'recClassNoDay00001' }], fldDemoObdSmDCnBt: { name: 'Regular' } } });
    const ok = mkEnr('recEnrA00000000001', 'recStudentA0000001');
    const four = custom([ok, bad(1), bad(2), bad(3), bad(4)], []);
    await expect(runScript(script('cleanup'), { base: four.base, nowMs: SUN_NIGHT })).rejects.toThrow(/4 enrollments have planning problems \(more than 3\)/);
    const three = custom([ok, bad(1), bad(2), bad(3)], []);
    expect((await runScript(script('cleanup'), { base: three.base, nowMs: SUN_NIGHT })).result.planProblems).toBe(3);
  });

  it('fix 3: rows of an enrollment with a planning problem are KEPT (never tagged)', async () => {
    const problemEnr = { id: 'recEnrBad000000001', cells: { fldDemoTYEQJkdOCx: [{ id: 'recStudentB0000001' }], fldDemoeFWHxbNLBq: [{ id: 'recClassNoDay00001' }], fldDemoObdSmDCnBt: { name: 'Regular' } } };
    const rows = [row('recProblem00000001', 'recStudentB0000001', mon, '2026-11-23', { [ENRF]: [{ id: 'recEnrBad000000001' }] })];
    const { base, writes } = custom([mkEnr('recEnrA00000000001', 'recStudentA0000001'), problemEnr], rows);
    const { result } = await runScript(live(script('cleanup')), { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ wouldTag: 0, tagged: 0, kept: { 'enrollment has a planning problem': 1 } });
    expect(writes).toEqual([]);
  });

  it('fix 3: tag cap = MAX_TAGS 60, or 15% of the window when smaller (never below 10); a live run over it stops, a dry run says so', async () => {
    expect(script('cleanup')).toMatch(/^const MAX_TAGS = 60;/m);
    expect(script('cleanup')).toMatch(/^const MAX_TAG_SHARE = 0\.15;/m);
    const enr = [mkEnr('recEnrA00000000001', 'recStudentA0000001')];
    const many = Array.from({ length: 61 }, (_, i) => stale(`recStale${String(i).padStart(10, '0')}`, `recStudentS${String(i).padStart(7, '0')}`, '2026-11-23'));
    // 340 protected rows too: 401 in the window, 15% = 61, so the absolute MAX_TAGS 60 is the cap
    const protectedRows = Array.from({ length: 340 }, (_, i) => row(`recProt${String(i).padStart(11, '0')}`, `recStudentP${String(i).padStart(7, '0')}`, mon, '2026-12-07', { fldDemorSfWeITcDx: { name: 'Make Up' } }));
    const w = custom(enr, [...many, ...protectedRows]);
    const dry = await runScript(script('cleanup'), { base: w.base, nowMs: SUN_NIGHT });
    expect(dry.result).toMatchObject({ wouldTag: 61, tagCap: 60, overCap: true });
    await expect(runScript(live(script('cleanup')), { base: w.base, nowMs: SUN_NIGHT })).rejects.toThrow(/61 rows is more than the tag cap 60/);
    expect(w.writes).toEqual([]);
    // 15%: 100 rows in the window, 16 stale -> cap 15
    const keepers = Array.from({ length: 84 }, (_, i) => row(`recKeep${String(i).padStart(11, '0')}`, `recStudentK${String(i).padStart(7, '0')}`, mon, '2026-11-30', { fldDemorSfWeITcDx: { name: 'Make Up' } }));
    const w2 = custom(enr, [...many.slice(0, 16), ...keepers]);
    await expect(runScript(live(script('cleanup')), { base: w2.base, nowMs: SUN_NIGHT })).rejects.toThrow(/16 rows is more than the tag cap 15/);
    expect(w2.writes).toEqual([]);
  });

  it('fix 4: a booking/walk-in row (creation note) and a row with no enrollment link are protected; a Recently Withdrawn row without one is not', async () => {
    const rows = [
      stale('recBooked000000001', 'recStudentQ0000001', '2026-11-23', { fldDemovhGHaPsylq: 'Created by Zapier Booking Processor on 11/20/26' }),
      row('recNoEnroll0000001', 'recStudentR0000001', mon, '2026-11-23'),
      row('recWithdrawn000001', 'recStudentW0000001', mon, '2026-11-30', { fldDemorSfWeITcDx: { name: 'Recently Withdrawn (Switched/Cancelled)' } }),
    ];
    const { base } = custom([mkEnr('recEnrA00000000001', 'recStudentA0000001')], rows, LIVE_BASE);
    const { result } = await runScript(script('cleanup'), { base, nowMs: SUN_NIGHT });
    expect(result.kept).toMatchObject({ 'creation note': 1, 'no enrollment link': 1 });
    expect(result).toMatchObject({ wouldTag: 1, tagWhy: { 'not in plan': 1 } });
  });

  it('should-fix: ONE duplicate-enrollment rule: the lowest enrollment id wins in GENERATE and CLEANUP alike', async () => {
    // two enrollments for the same student + class; the view lists the HIGHER id first
    const enr = [mkEnr('recEnrZ00000000009', 'recStudentA0000001'), mkEnr('recEnrB00000000002', 'recStudentA0000001')];
    const g = custom(enr, []);
    const gen = await runScript(script('generate').replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;'), { base: g.base, nowMs: SAT });
    const made = g.writes.flatMap((x: { fields?: Record<string, { id: string }[]>[] }) => x.fields || []);
    expect(gen.result).toMatchObject({ created: 3, duplicateEnrollment: 3 });
    expect(new Set(made.map((f: Record<string, { id: string }[]>) => f[ENRF][0].id))).toEqual(new Set(['recEnrB00000000002']));
    // CLEANUP keeps the row on the winning enrollment and tags the one on the other
    const rows = [
      row('recDemoQlmquxzmGu', 'recStudentA0000001', mon, '2026-11-23', { [ENRF]: [{ id: 'recEnrB00000000002' }] }),
      row('recDemoBXasDNBjuR', 'recStudentA0000001', mon, '2026-11-30', { [ENRF]: [{ id: 'recEnrZ00000000009' }] }),
    ];
    const c = custom(enr, rows);
    const { result } = await runScript(script('cleanup'), { base: c.base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ keptUnchanged: 1, wouldTag: 1, tagWhy: { 'changed: enrollment': 1 }, duplicateEnrollmentSlots: 3 });
  });

  it('should-fix: ONE CLOSED_DATES and one rules block, pasted into both scripts and imported by the app', async () => {
    // @ts-expect-error plain .mjs helper
    const { rulesForScripts } = await import('../scripts/build-airtable-rolling.mjs');
    for (const n of ['generate', 'cleanup', 'cleanup-dryrun']) {
      expect(script(n)).toContain(rulesForScripts());
      expect(script(n).match(/^const CLOSED_DATES = /gm)).toHaveLength(1);
    }
    for (const n of ['generate.main.js', 'cleanup.main.js', 'core.js']) expect(readFileSync(join(root, 'airtable/rolling/src', n), 'utf8')).not.toMatch(/const CLOSED_DATES/);
    expect(readFileSync(join(root, 'server/rollingAttendance.mjs'), 'utf8')).toMatch(/from '\.\.\/airtable\/rolling\/src\/rules\.js'/);
  });

  it('should-fix: the app generator follows the same rules (Recently Withdrawn, NA - No Classes, closures, duplicates)', async () => {
    // @ts-expect-error plain .mjs
    const app = await import('../server/rollingAttendance.mjs');
    // @ts-expect-error plain .js (shared with the Airtable scripts)
    const rules = await import('../airtable/rolling/src/rules.js');
    expect(app.builtInClosures).toBe(rules.builtInClosures);
    expect(app.inPause).toBe(rules.inPause);
    // the app only accepts real-format record ids (rec + 14 characters)
    const cls = 'recDemoPqYgxHCojM';
    const e = (id: string, student: string, detail = 'Regular') => ({ id, fields: { fldDemoTYEQJkdOCx: [student], fldDemoeFWHxbNLBq: [cls], fldDemoObdSmDCnBt: detail } });
    const plan = app.planRolling({
      enrollments: [e('recDemoiYuAcINYTI', 'recDemoJdllLeLXgd'), e('recDemoFuisAuXFnn', 'recDemoJdllLeLXgd'), e('recDemotQhXeNYQqJ', 'recDemoPSubKvxOka', 'Recently Withdrawn (Switched/Cancelled)')],
      classDays: new Map([[cls, 'Monday']]),
      existing: [{ id: 'recDemoxaaZFLrgjc', fields: { fldDemoGnUMhzyagw: '2026-11-30', fldDemovHFTpZsbKZ: [cls], fldDemoNGvSZjUkeG: ['recDemoyLLkWsvtNj'], fldDemoiDROQEMqgQ: 'NA - No Classes Today / This Week' } }],
      closures: [], today: '2026-11-21',
    });
    // Mondays 23 Nov, 30 Nov (NA day: closed), 7 Dec; Recently Withdrawn makes nothing; the lower enrollment id wins
    expect(plan.creates.map((c: { date: string }) => c.date)).toEqual(['2026-11-23', '2026-12-07']);
    expect(new Set(plan.creates.map((c: { enrollmentId: string }) => c.enrollmentId))).toEqual(new Set(['recDemoFuisAuXFnn']));
    expect(plan.creates.some((c: { studentId: string }) => c.studentId === 'recDemoPSubKvxOka')).toBe(false);
  });
});

describe('TEST base field mapping in the rolling scripts', () => {
  const live = (src: string) => src.replace(/^const DRY_RUN = true;$/m, 'const DRY_RUN = false;').replace(/^const LIVE_TAGS_OK = '';/m, "const LIVE_TAGS_OK = 'Live tagging approved 2026-11-22';");
  it('the retired TEST base is gone from ABSENT_FIELD (it is an unknown base and stops)', () => {
    for (const n of ['generate', 'cleanup', 'cleanup-dryrun']) {
      expect(script(n)).toMatch(/^const ABSENT_FIELD = \{ appDemohSDeqkOvhL: 'fldDemokyOGSvrdpy', appDemoQQnVtsJJwI: 'fldDemokyOGSvrdpy' \};$/m);
      expect(script(n)).not.toMatch(/appDemoXfbXttQwuX: 'fldDemoIDYovaNRnm'/);
      expect(script(n)).not.toMatch(/(ROW_TAG|PROTECT_FORMULA|ABSENT_FIELD)\[base\.id\] \|\| null/);
    }
  });
  it('TEST base: a stale row is TAGGED with the three tag fields; a row with an absent mark (fldDemokyOGSvrdpy) is protected', async () => {
    const rows = [
      row('recDemoOKgoJCfvNm', 'recStudentX0000001', 'recClassMon0000001', '2026-11-23', STALE),
      row('recDemookHQDdKRmq', 'recStudentY0000001', 'recClassMon0000001', '2026-11-30', { ...STALE, fldDemokyOGSvrdpy: true }),
    ];
    const { base, writes } = world(rows, 'appDemoQQnVtsJJwI');
    const { result } = await runScript(live(script('cleanup')), { base, nowMs: SUN_NIGHT });
    expect(result).toMatchObject({ tagged: 1, kept: { 'absent mark': 1 } });
    expect(writes).toEqual([{ op: 'update', table: CA, records: [{ id: 'recDemoOKgoJCfvNm', fields: { fldDemoZHoykdiCNX: true, fldDemoWghZbGORvd: '2026-11-22', fldDemoVuAQgtIQHb: result.runId } }] }]);
  });
});
