// MiMA "Rolling attendance: GENERATE" (Airtable automation, Sunday ~7:15 PM HST, 15 min after CLEANUP). Built OFF.
// For every enrollment in the Enrollments view "Generate_Attendance_For_All_Days", create one Current_Attendances row for
// every class day in the next 3 weeks (the coming Monday through the Sunday 3 weeks later), skipping:
//   - closures (built-in holidays incl. Thanksgiving + the ONE CLOSED_DATES list in the rules block),
//   - days before the enrollment's first day or after its last day,
//   - any date that already has a row for that student + class (a protected row, or any row the cleanup kept).
//   - pause windows: after pause_starts_after and strictly before pause_ends; see inPause().
// v1.14.18: a row CLEANUP tagged for deletion (tagged_for_deletion) counts as NOT there, so a fresh row may be created for
// that slot. The tagged row itself is left alone (not untagged, not unlinked, not deleted).
// Writes ONLY: student_linked, class_linked, enrollment_linked, attendance_date, attendance_detail (the enrollment's default
// detail), WEEK, pause_end_date, record_created_by. NEVER attendance_code, present_yes_no or notes_about_enrollment.
// Never deletes anything.
// DRY_RUN = true (default): reads only and reports the counts. Live creation requires manually enabling the
// automation in Airtable and setting DRY_RUN to false.
const DRY_RUN = true;
const WEEKS = 3;
const MAX_CREATES = 900; // safety stop: ~460 rows per 3 weeks today
const CREATED_BY = 'Rolling attendance GENERATE (Airtable automation) rolling 3-week generator';
async function main(nowMs) {
  const today = hstToday(nowMs);
  const win = rollingWindow(today, WEEKS);
  const runId = 'gen-' + win.from + '-' + new Date(nowMs).toISOString().slice(0, 16);
  const { tag } = knownBase(base.id); // NO-GO fix 2: an unknown base stops here (dry run too)
  const closed = closedDays(win);
  const ca = base.getTable(TABLES.ca);

  // Existing rows in the window: their student|class|date keys win (nothing is ever created on top of them).
  const have = new Set();
  const naDays = new Set(); // "NA - No Classes Today / This Week" on a class + date = treat as closed for that class
  let existing = 0;
  let taggedIgnored = 0;
  for (const r of (await ca.selectRecordsAsync({ fields: [F.student, F.classLink, F.date, F.copyAutomation, ...(tag ? [tag.flag] : [])] })).records) {
    const d = isoDay(r.getCellValue(F.date));
    if (!d || d < win.from || d > win.to) continue;
    if (tag && r.getCellValue(tag.flag) === true) { taggedIgnored++; continue; } // tagged by CLEANUP = not there
    existing++;
    const cls = ids(r.getCellValue(F.classLink));
    for (const s of ids(r.getCellValue(F.student))) for (const c of cls) have.add(s + '|' + c + '|' + d);
    if (NA_NO_CLASSES.test(str(r.getCellValue(F.copyAutomation)))) for (const c of cls) naDays.add(c + '|' + d);
  }

  const plan = await planWindow(win, closed, naDays);
  const creates = [];
  const skipped = { exists: 0, ...plan.skipped };
  for (const s of plan.slots) { // slots are unique (one enrollment per slot, lowest record id: the shared duplicate rule)
    if (have.has(s.key)) { skipped.exists++; continue; }
    const fields = {
      [F.student]: [{ id: s.studentId }], [F.classLink]: [{ id: s.classId }], [F.enrollment]: [{ id: s.enrollmentId }], [F.date]: s.date,
      [F.detail]: { name: s.detail }, [F.week]: { name: 'WEEK ' + s.week }, [F.createdBy]: CREATED_BY + ' ' + runId,
    };
    if (s.pauseEnd) fields[F.pauseEnd] = s.pauseEnd;
    creates.push(fields);
  }
  const paused = plan.paused;
  const problems = plan.problems;
  const allowed = new Set([F.student, F.classLink, F.enrollment, F.date, F.detail, F.week, F.pauseEnd, F.createdBy]);
  for (const c of creates) for (const k of Object.keys(c)) if (!allowed.has(k) || k === ATTENDANCE_CODE || k === F.present) throw new Error('field not allowed: ' + k);

  const report = { runId, dryRun: DRY_RUN, window: win.from + '..' + win.to, enrollments: plan.enrollments, existingInWindow: existing, taggedIgnored,
    toCreate: creates.length, ...skipped, closedDates: [...closed].filter((d) => d >= win.from && d <= win.to).sort() };
  console.log(JSON.stringify(report));
  if (!closedDatesList(CLOSED_DATES).length) console.log('WARNING: closures not configured (no studio calendar, CLOSED_DATES empty): only the built-in holidays are skipped. Closed in this window: ' + (report.closedDates.join(', ') || 'none'));
  if (paused.length) console.log('Paused enrollments: ' + paused.join(' | '));
  if (problems.length) console.log('Problems (not created): ' + problems.slice(0, 40).join(' | '));
  let created = 0;
  if (!DRY_RUN) {
    if (creates.length > MAX_CREATES) throw new Error('Stopped: ' + creates.length + ' rows is more than MAX_CREATES ' + MAX_CREATES + '. Ask Gabe.');
    for (let i = 0; i < creates.length; i += 50) {
      const made = await ca.createRecordsAsync(creates.slice(i, i + 50).map((fields) => ({ fields })));
      created += made.length;
    }
  }
  output.set('runId', runId);
  output.set('dryRun', DRY_RUN);
  output.set('window', report.window);
  output.set('toCreate', creates.length);
  output.set('created', created);
  output.set('skippedExisting', skipped.exists);
  output.set('skippedClosed', skipped.closed);
  output.set('problems', skipped.problems);
  output.set('skippedPaused', skipped.paused);
  return { ...report, created };
}
await main(Date.now());
