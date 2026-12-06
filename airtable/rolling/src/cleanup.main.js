// MiMA "Rolling attendance: CLEANUP" (Airtable automation, Sunday ~7:00 PM HST, 15 min before GENERATE). Built OFF.
// v1.14.18 (Gabe, 22 Nov 2026): SOFT DELETE. CLEANUP never deletes anything. It looks at every Current_Attendances row in the
// next 3 weeks (the coming Monday through the Sunday 3 weeks later; never today or the past), keeps the protected ones, and
// TAGS every other row: tagged_for_deletion = true, tagged_for_deletion_on = today (HST), tagged_by_run = this run's id.
// A tagged row is treated as non-existent by GENERATE (it may create a fresh row for that slot) and by the iPad app.
// It never untags a row, never unlinks a row from its enrollment, and never touches attendance_code (read only).
// Protected = present/absent mark, any attendance code a person set, trial / drop-in / make-up / New To Class and the other
// special details, any coach or admin note, a reported absence (admin review), promotion marks, copy automation.
// Cleanup rules:
//   R1 KEEP_UNCHANGED (default true): an unprotected row that GENERATE would make again exactly (same student, class, date,
//      enrollment, attendance_detail and pause_end_date; WEEK and record_created_by are not compared) is KEPT, not tagged.
//      Only stale rows are tagged: no longer in the plan (withdrawn, ended, paused, closed day, class moved), changed (the
//      enrollment's detail or pause end changed), or a duplicate of a slot that already has a row. Same end state as
//      "tag all + re-create", without ~460 tagged rows piling up every Sunday, and a failed GENERATE can't blank a roster.
//      KEEP_UNCHANGED = false gives the original "tag every unprotected row" behaviour.
//   R2 the P5 formula field protected_keep_on_sunday_clear is read too (LIVE): keep when EITHER it or the script says keep;
//      disagreements appear in the run report.
//   R3 live tagging checks the three tag fields' types first, writes only those three fields, and re-reads each batch right
//      before writing it (a row marked or noted since the first read is skipped).
//   R4 one CLOSED_DATES list (in the shared rules block), so CLEANUP and GENERATE always agree on closed days.
// Additional guards:
//   2 an unknown base STOPS the script (LIVE + the TEST duplicate only); never "no tag fields, carry on".
//   3 guards: the run STOPS (dry run too) when the plan is empty or has more than MAX_PLAN_PROBLEMS problem enrollments;
//     rows of an enrollment the plan could not use are KEPT; live tagging stops above the tag cap (MAX_TAGS = 60, or 15% of
//     the window's rows when that is smaller, never below 10).
//   4 booking / walk-in rows (creation note) and rows with no enrollment link are protected (unless Recently Withdrawn).
//   should-fix: one duplicate-enrollment rule and one rules block shared with the app's generator (see rules).
// DRY_RUN = true (default): reads only, reports the counts,
// writes NOTHING.
const DRY_RUN = true;
const LIVE_TAGS_OK = ''; // must be exactly 'Live tagging approved <date>' before any row is tagged
const WEEKS = 3;
const MAX_TAGS = 60; // NO-GO fix 3: hard stop above 60 tags in one run (revision 2 expects a handful a week)
const MAX_TAG_SHARE = 0.15; // ...or above 15% of the window's rows when that is smaller (never below MIN_TAG_CAP)
const MIN_TAG_CAP = 10;
const MAX_PLAN_PROBLEMS = 3; // NO-GO fix 3: more problem enrollments than this = something is wrong upstream; stop
const KEEP_UNCHANGED = true; // R1: keep rows GENERATE would re-create unchanged (only stale rows are tagged)
const TAGGED_TOTAL_WARN = 1500; // R1: say so when the table holds this many tagged rows (removal needs a separate GO)

async function main(nowMs) {
  const today = hstToday(nowMs);
  const win = rollingWindow(today, WEEKS);
  const runId = 'clean-' + win.from + '-' + new Date(nowMs).toISOString().slice(0, 16);
  const { tag, formula, absentField } = knownBase(base.id); // NO-GO fix 2: unknown base = stop, before any read
  const ca = base.getTable(TABLES.ca);
  const read = [F.student, F.classLink, F.enrollment, F.date, F.detail, F.pauseEnd, F.present, ATTENDANCE_CODE, F.inClassNotes, F.recordCoachNote,
    F.adminReviewStatus, F.adminReviewNotes, F.promotionEvent, F.promoted, F.copyAutomation, F.creationNote, absentField, tag.flag, formula];
  /** '' = not protected, else why it is kept. R2: the formula field can only ADD protection. */
  const keepWhy = (r, disagree) => {
    const why = protectedReason((f) => r.getCellValue(f), absentField);
    const fv = r.getCellValue(formula);
    const formulaKeeps = fv === 1 || fv === true || fv === '1';
    if (formulaKeeps && !why) { if (disagree) disagree.push(r.id + ': formula keeps, script would tag'); return 'protected formula'; }
    if (!formulaKeeps && why && disagree) disagree.push(r.id + ': script keeps (' + why + '), formula would not');
    return why;
  };
  const rows = (await ca.selectRecordsAsync({ fields: read })).records;
  const inWin = [];
  const naDays = new Set();
  let taggedTotal = 0;
  let alreadyTagged = 0;
  for (const r of rows) {
    const isTagged = r.getCellValue(tag.flag) === true;
    if (isTagged) taggedTotal++;
    const d = isoDay(r.getCellValue(F.date));
    if (!d || d < win.from || d > win.to || d <= today) continue;
    if (isTagged) { alreadyTagged++; continue; } // already tagged: left as is (never untagged)
    inWin.push({ r, d });
    if (NA_NO_CLASSES.test(str(r.getCellValue(F.copyAutomation)))) for (const c of ids(r.getCellValue(F.classLink))) naDays.add(c + '|' + d);
  }
  const inWindow = inWin.length + alreadyTagged;
  const closedDates = [...closedDays(win)].filter((d) => d >= win.from && d <= win.to).sort();
  // NO-GO fix 3: the plan is always built (it decides what is stale AND which enrollments have problems).
  const plan = await planWindow(win, closedDays(win), naDays);
  const stopIf = (cond, why) => {
    if (!cond) return;
    console.log(JSON.stringify({ runId, dryRun: DRY_RUN, window: win.from + '..' + win.to, inWindow, planSlots: plan.slots.length, planProblems: plan.problems.length, stopped: why }));
    if (plan.problems.length) console.log('Plan problems: ' + plan.problems.slice(0, 40).join(' | '));
    throw new Error('Stopped (nothing tagged): ' + why);
  };
  stopIf(!plan.slots.length, 'the plan is empty (' + plan.enrollments + ' enrollments in the generator view). Check the view, the classes and the closures.');
  stopIf(plan.problems.length > MAX_PLAN_PROBLEMS, plan.problems.length + ' enrollments have planning problems (more than ' + MAX_PLAN_PROBLEMS + '). Fix them first.');
  const disagree = [];
  const kept = {};
  const keep = (why) => { const k = why.replace(/ \(.*\)$/, ''); kept[k] = (kept[k] || 0) + 1; };
  const unprotected = [];
  const claimed = new Set(); // slots that already have a kept row (GENERATE would skip them)
  const slotKeys = (r, d) => { const out = []; for (const s of ids(r.getCellValue(F.student))) for (const c of ids(r.getCellValue(F.classLink))) out.push(s + '|' + c + '|' + d); return out; };
  for (const x of inWin) {
    let why = keepWhy(x.r, disagree);
    const en = ids(x.r.getCellValue(F.enrollment));
    if (!why && en.some((id) => plan.problemEnrollments.has(id))) why = 'enrollment has a planning problem'; // NO-GO fix 3
    if (why) { keep(why); for (const key of slotKeys(x.r, x.d)) claimed.add(key); continue; }
    unprotected.push(x);
  }
  const slotOf = new Map(plan.slots.map((s) => [s.key, s]));
  const toTag = [];
  const tagWhy = {};
  let keptUnchanged = 0;
  for (const { r, d } of unprotected) {
    let why = 'tag all unprotected (KEEP_UNCHANGED off)';
    if (KEEP_UNCHANGED) {
      const st = ids(r.getCellValue(F.student));
      const cl = ids(r.getCellValue(F.classLink));
      const key = st.length === 1 && cl.length === 1 ? st[0] + '|' + cl[0] + '|' + d : '';
      const slot = key ? slotOf.get(key) : null;
      const en = ids(r.getCellValue(F.enrollment));
      if (!slot) why = key ? 'not in plan' : 'not one student + one class';
      else if (claimed.has(key)) why = 'duplicate of a kept row';
      else if (en.length !== 1 || en[0] !== slot.enrollmentId) why = 'changed: enrollment';
      else if (str(r.getCellValue(F.detail)) !== slot.detail) why = 'changed: detail';
      else if (isoDay(r.getCellValue(F.pauseEnd)) !== (slot.pauseEnd || '')) why = 'changed: pause end';
      else { keptUnchanged++; claimed.add(key); continue; }
    }
    tagWhy[why] = (tagWhy[why] || 0) + 1;
    toTag.push({ id: r.id, date: d, detail: str(r.getCellValue(F.detail)) || '(blank)', why });
  }
  const byDetail = {};
  for (const x of toTag) byDetail[x.detail] = (byDetail[x.detail] || 0) + 1;
  const tagCap = Math.min(MAX_TAGS, Math.max(MIN_TAG_CAP, Math.ceil(MAX_TAG_SHARE * inWindow)));
  const report = { runId, dryRun: DRY_RUN, keepUnchanged: KEEP_UNCHANGED, window: win.from + '..' + win.to, inWindow, alreadyTagged,
    wouldTag: toTag.length, tagCap, overCap: toTag.length > tagCap, keptProtected: inWindow - alreadyTagged - toTag.length - keptUnchanged, keptUnchanged, kept, tagWhy,
    tagByDetail: byDetail, formulaDisagrees: disagree.length, taggedTotal, closedDates, planSlots: plan.slots.length, planProblems: plan.problems.length,
    duplicateEnrollmentSlots: plan.skipped.duplicateEnrollment };
  console.log(JSON.stringify(report));
  if (plan.problems.length) console.log('Plan problems (their rows are kept): ' + plan.problems.join(' | '));
  if (disagree.length) console.log('Formula vs script (kept either way): ' + disagree.slice(0, 20).join(' | '));
  if (toTag.length) console.log('Would tag: ' + toTag.slice(0, 40).map((x) => x.id + ' ' + x.date + ' ' + x.why).join(' | '));
  if (report.overCap) console.log('WARNING: ' + toTag.length + ' rows is more than the tag cap ' + tagCap + '; a live run would stop before tagging anything.');
  if (taggedTotal >= TAGGED_TOTAL_WARN) console.log('WARNING: ' + taggedTotal + ' tagged rows in the table. Removal requires separate approval.');
  output.set('runId', runId);
  output.set('dryRun', DRY_RUN);
  output.set('window', report.window);
  output.set('inWindow', inWindow);
  output.set('alreadyTagged', alreadyTagged);
  output.set('wouldTag', toTag.length);
  output.set('keptProtected', report.keptProtected);
  output.set('keptUnchanged', keptUnchanged);
  output.set('taggedTotal', taggedTotal);
  if (DRY_RUN) { output.set('tagged', 0); return { ...report, tagged: 0 }; }

  // ---------- live path (only reachable after DRY_RUN = false AND the OK string is filled in) ----------
  if (!/^Live tagging approved \d{4}-\d{2}-\d{2}$/.test(LIVE_TAGS_OK)) throw new Error('Stopped: live tagging needs LIVE_TAGS_OK.');
  if (toTag.length > tagCap) throw new Error('Stopped: ' + toTag.length + ' rows is more than the tag cap ' + tagCap + ' (MAX_TAGS ' + MAX_TAGS + ', ' + Math.round(MAX_TAG_SHARE * 100) + '% of ' + inWindow + '). Ask Gabe.');
  // R3: the three fields must be what we think they are before anything is written.
  const want = [[tag.flag, ['checkbox']], [tag.on, ['date']], [tag.run, ['singleLineText', 'multilineText']]];
  for (const [id, types] of want) {
    const t = ca.getField(id).type;
    if (!types.includes(t)) throw new Error('Stopped: field ' + id + ' is ' + t + ', expected ' + types.join(' or ') + '.');
  }
  const allowed = new Set([tag.flag, tag.on, tag.run]);
  let tagged = 0;
  let skippedOnRecheck = 0;
  for (let i = 0; i < toTag.length; i += 50) {
    const batch = toTag.slice(i, i + 50);
    // R3: re-read this batch right before writing; skip anything protected or tagged since the first read.
    const fresh = new Map((await ca.selectRecordsAsync({ fields: read, recordIds: batch.map((x) => x.id) })).records.map((r) => [r.id, r]));
    const ok = batch.filter((x) => { const r = fresh.get(x.id); return r && r.getCellValue(tag.flag) !== true && !keepWhy(r, null); });
    skippedOnRecheck += batch.length - ok.length;
    if (!ok.length) continue;
    const updates = ok.map((x) => ({ id: x.id, fields: { [tag.flag]: true, [tag.on]: today, [tag.run]: runId } }));
    // ONLY the three tag fields. No delete, no unlink, never attendance_code.
    for (const u of updates) for (const k of Object.keys(u.fields)) if (!allowed.has(k) || k === ATTENDANCE_CODE) throw new Error('field not allowed: ' + k);
    await ca.updateRecordsAsync(updates);
    tagged += ok.length;
  }
  output.set('tagged', tagged);
  output.set('skippedOnRecheck', skippedOnRecheck);
  return { ...report, tagged, skippedOnRecheck };
}
await main(Date.now());
