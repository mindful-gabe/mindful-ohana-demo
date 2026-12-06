// Contractor app part 4 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): a coach's or assistant's own upcoming classes and
// weekly schedule, plus their own roster photo / rank / tenure ("Coach since …").
// Strictly READ ONLY: never writes Airtable or Blobs, never reads attendance_code or guardian contacts, never sends anything.
// Own data only (personal passcode): matches ONLY the signed-in coach's own staff record (by staffId, mapped pay name, or
// unique first name among coaching/assisting enrollments; never guesses if ambiguous).

import { CLOSED_DATES, SKIPPED_ENROLLMENT_DETAILS, closedDatesList, enrollmentOrder } from '../airtable/rolling/src/rules.js';
import { addDays, builtInClosures, GEN_ENR, inPause } from './rollingAttendance.mjs';
import { classLabel, classMinutes, F, isRecId, SF, startedAttending, STU } from './mapping.mjs';
import { RET_STU } from './retention.mjs';
import { weekdayNumber } from './schedule.mjs';

export const CONTRACTOR_CLASSES_DAYS = 28;
/** Safe read-only Students display fields for a coach's own profile (never phones, emails, guardians, DOB or notes). */
export const STAFF_PROFILE_FIELDS = Object.freeze({
  name: SF.name,
  first: SF.first,
  photo: SF.photo,
  rank: RET_STU.rank,
  firstDayCurrent: STU.firstDayCurrent,
  firstDayPrevious: STU.firstDayPrevious,
  firstDayLegacy: STU.firstDayLegacy,
});
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON_FIRST = [1, 2, 3, 4, 5, 6, 0];
const STAFF_ROLE_RE = /\b(head\s*coach|coaching\s*staff|coach|assistant\s*coach|junior\s*assistant|assistant|assisting)\b/i;

const textOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return '';
  return typeof x === 'object' ? String(x.name ?? x.id ?? '').trim() : String(x).trim();
};

const idsOf = (v) =>
  Array.isArray(v)
    ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => isRecId(x))
    : [];

const isoDay = (v) => {
  const s = textOf(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

const weekdayOf = (ymd) => new Date(`${ymd}T12:00:00Z`).getUTCDay();

const cleanName = (s) =>
  String(s ?? '')
    .trim()
    .replace(/^(head\s*coach|assistant\s*coach|coach|assistant)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

export function isStaffEnrollment(status, detail) {
  return STAFF_ROLE_RE.test(String(status || '')) || STAFF_ROLE_RE.test(String(detail || ''));
}

export function staffRoleLabel(status, detail, fallbackTitle = 'Coach') {
  const combined = `${status || ''} ${detail || ''}`.trim();
  if (/head\s*coach/i.test(combined)) return 'Head Coach';
  if (/junior\s*assistant/i.test(combined)) return 'Junior Assistant';
  if (/assistant\s*coach/i.test(combined)) return 'Assistant Coach';
  if (/assist/i.test(combined)) return 'Assistant';
  if (/coach/i.test(combined)) return 'Coach';
  return fallbackTitle || 'Coach';
}

export function formatTimeMinutes(mins) {
  if (!Number.isFinite(mins) || mins < 0 || mins >= 1440) return null;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ap = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
}

export function durationForClass(info, label, defaultMinutes = 55) {
  if (Number.isFinite(info?.durationMinutes) && info.durationMinutes > 0) return info.durationMinutes;
  if (/mini ninjas/i.test(label || '')) return 45;
  if (/samurai squad/i.test(label || '')) return 55;
  return defaultMinutes;
}

/**
 * Extract safe display fields from a Students record (photo, name, firstName, rank, startedOn).
 * Never touches phones, emails, guardians, DOB or notes.
 */
export function staffProfileOf(rec, fieldIds = STAFF_PROFILE_FIELDS) {
  const f = rec?.fields || {};
  const rawPhotos = Array.isArray(f[fieldIds.photo]) ? f[fieldIds.photo] : [];
  const photos = rawPhotos
    .filter((a) => a && a.url)
    .slice(-1)
    .map((a) => ({
      id: String(a.id ?? a.url),
      url: String(a.url),
      ...(a.filename ? { filename: String(a.filename) } : {}),
    }));
  return {
    id: rec.id,
    name: textOf(f[fieldIds.name]) || textOf(f[fieldIds.first]) || '',
    firstName: textOf(f[fieldIds.first]) || '',
    photos,
    rank: textOf(f[fieldIds.rank]) || null,
    startedOn: startedAttending(f, []),
  };
}

/**
 * Deterministic, own-record-only match from the signed-in coach to their own staff Students profile:
 * 1) Exact Airtable record ID (`coach.staffId`)
 * 2) Exact full-name match against their payroll name (`payName`, stripping any leading "Coach " prefix)
 * 3) Unique first-name match among staff profiles (if 0 or >1 match, returns null — never guesses!)
 */
export function matchStaffProfile(coach, payName, profiles) {
  const list = Array.isArray(profiles) ? profiles : [];
  if (coach?.staffId && isRecId(coach.staffId)) {
    const byId = list.find((p) => p.id === coach.staffId);
    if (byId) return byId;
  }
  const normPay = cleanName(payName).toLowerCase();
  if (normPay) {
    const exact = list.filter((p) => cleanName(p.name).toLowerCase() === normPay);
    if (exact.length === 1) return exact[0];
  }
  const first = cleanName(coach?.first).split(' ')[0]?.toLowerCase() || '';
  if (first) {
    const hits = list.filter((p) => {
      const pFirst = (cleanName(p.firstName) || cleanName(p.name).split(' ')[0] || '').toLowerCase();
      return pFirst === first;
    });
    if (hits.length === 1) return hits[0];
  }
  return null;
}

/**
 * Pure builder for a coach's own weekly schedule and upcoming 28-day class list.
 * Respects enrollment firstDay/lastDay, shared inPause rule, studio closures (built-in + calendar),
 * one-off cover rows in Current_Attendances, and the coach's own saved Time off notes.
 */
export function buildContractorClasses({
  coach,
  profile,
  enrollments = [],
  classesById = new Map(),
  upcomingRows = [],
  closures = [],
  timeOffNotes = [],
  today,
  tz = 'Pacific/Honolulu',
  days = CONTRACTOR_CLASSES_DAYS,
  defaultClassMinutes = 55,
  calendarStatus = 'not_configured',
}) {
  const matched = !!profile;
  const studentId = profile?.id ?? null;

  const safeProfile = {
    key: coach.key,
    label: coach.first || coach.key,
    name: profile ? cleanName(profile.name) || coach.first || coach.key : coach.first || coach.key,
    title: coach.title || 'Coach',
    photos: profile?.photos || [],
    rank: profile?.rank || null,
    startedOn: profile?.startedOn || null,
  };

  // Own staff enrollments only (sorted by shared enrollmentOrder so lowest record ID wins on duplicates)
  const weekly = [];
  if (studentId) {
    const orderedEnrollments = [...enrollments].sort((a, b) => enrollmentOrder({ id: String(a?.id ?? '') }, { id: String(b?.id ?? '') }));
    for (const e of orderedEnrollments) {
      const f = e?.fields || {};
      const students = idsOf(f[GEN_ENR.student]);
      if (!students.includes(studentId)) continue;
      const status = textOf(f[GEN_ENR.status]);
      const detail = textOf(f[GEN_ENR.defaultDetail]);
      if (SKIPPED_ENROLLMENT_DETAILS.includes(detail)) continue;
      if (!isStaffEnrollment(status, detail)) continue;
      if (/withdrawn|cancell?ed\b|previously|deprecated/i.test(status)) continue;
      const lastDay = isoDay(f[GEN_ENR.lastDay]);
      if (lastDay && lastDay < today) continue;
      const classId = idsOf(f[GEN_ENR.classLink])[0];
      if (!classId) continue;
      const info = classesById.get(classId);
      if (!info || /inactive/i.test(info.active || '')) continue;
      const wd = weekdayNumber(info.day);
      if (wd == null) continue;
      const label = classLabel(info.name, info.simpleName);
      const mins = classMinutes(label);
      const durationMinutes = durationForClass(info, label, defaultClassMinutes);
      weekly.push({
        classId,
        label,
        day: DAY_NAMES[wd],
        weekday: wd,
        timeMinutes: mins,
        timeText: formatTimeMinutes(mins),
        durationMinutes,
        role: staffRoleLabel(status, detail, coach.title),
        status: status || detail || 'Coach',
        firstDay: isoDay(f[GEN_ENR.firstDay]),
        lastDay,
        pauseStarts: isoDay(f[GEN_ENR.pauseStarts]),
        pauseEnds: isoDay(f[GEN_ENR.pauseEnds]),
      });
    }
  }

  // Dedupe same classId + weekday (keep first) and sort Mon..Sat..Sun, then start time
  const dedupedWeekly = [];
  const seenWeekly = new Set();
  for (const w of weekly) {
    const k = `${w.classId}|${w.weekday}`;
    if (seenWeekly.has(k)) continue;
    seenWeekly.add(k);
    dedupedWeekly.push(w);
  }
  dedupedWeekly.sort(
    (a, b) =>
      MON_FIRST.indexOf(a.weekday) - MON_FIRST.indexOf(b.weekday) ||
      a.timeMinutes - b.timeMinutes ||
      a.label.localeCompare(b.label)
  );

  // Merge built-in holidays + studio calendar closures across the window
  const windowEnd = addDays(today, days - 1);
  const years = new Set([Number(today.slice(0, 4)), Number(windowEnd.slice(0, 4))]);
  const closureMap = new Map();
  for (const yr of years) {
    for (const c of builtInClosures(yr)) {
      if (c.date >= today && c.date <= windowEnd) closureMap.set(c.date, c.title);
    }
  }
  for (const d of closedDatesList(CLOSED_DATES)) {
    if (d >= today && d <= windowEnd && !closureMap.has(d)) closureMap.set(d, 'Studio closed');
  }
  for (const c of closures || []) {
    if (c?.date && c.date >= today && c.date <= windowEnd) {
      closureMap.set(c.date, c.title || 'Studio closed');
    }
  }

  // Active (non-withdrawn) own time-off notes
  const activeTimeOff = (timeOffNotes || []).filter((n) => n && !n.withdrawnAt && n.from && n.to && n.to >= today);
  const timeOffFor = (date) => activeTimeOff.find((n) => n.from <= date && date <= n.to) || null;

  // One-off covering / extra rows from Current_Attendances (own studentId + staff detail only)
  const coverByDate = new Map();
  if (studentId) {
    for (const r of upcomingRows || []) {
      const f = r?.fields || {};
      if (!idsOf(f[F.student]).includes(studentId)) continue;
      const date = isoDay(f[F.date]);
      if (!date || date < today || date > windowEnd) continue;
      const detail = textOf(f[F.detail]);
      if (!detail || SKIPPED_ENROLLMENT_DETAILS.includes(detail) || /hidden/i.test(detail)) continue;
      if (!isStaffEnrollment('', detail)) continue;
      const classId = idsOf(f[F.classLink])[0];
      if (!classId) continue;
      const info = classesById.get(classId);
      const label = info ? classLabel(info.name, info.simpleName) : 'Class';
      const mins = classMinutes(label);
      const durationMinutes = durationForClass(info, label, defaultClassMinutes);
      const list = coverByDate.get(date) ?? [];
      list.push({
        classId,
        label,
        timeMinutes: mins,
        timeText: formatTimeMinutes(mins),
        durationMinutes,
        role: staffRoleLabel('', detail, coach.title),
      });
      coverByDate.set(date, list);
    }
  }

  // Build date-by-date upcoming list
  const tomorrow = addDays(today, 1);
  const upcoming = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const wd = weekdayOf(date);
    const closureTitle = closureMap.get(date) || null;
    const toNote = timeOffFor(date);
    const items = [];
    const seenClass = new Set();

    for (const w of dedupedWeekly) {
      if (w.weekday !== wd) continue;
      if (w.firstDay && date < w.firstDay) continue;
      if (w.lastDay && date > w.lastDay) continue;
      seenClass.add(w.classId);
      let state = 'scheduled';
      if (closureTitle) state = 'closed';
      else if (
        inPause(date, { pauseStarts: w.pauseStarts, pauseEnds: w.pauseEnds, status: w.status }) ||
        (!w.pauseStarts && !w.pauseEnds && /paused/i.test(w.status))
      ) {
        state = 'paused';
      } else if (toNote) state = 'time_off';
      items.push({
        classId: w.classId,
        label: w.label,
        timeMinutes: w.timeMinutes,
        timeText: w.timeText,
        durationMinutes: w.durationMinutes,
        role: w.role,
        state,
        source: 'regular',
        closureTitle: state === 'closed' ? closureTitle : null,
        timeOffNote: state === 'time_off' ? toNote.note || null : null,
      });
    }

    for (const c of coverByDate.get(date) || []) {
      if (seenClass.has(c.classId)) continue;
      seenClass.add(c.classId);
      let state = 'scheduled';
      if (closureTitle) state = 'closed';
      else if (toNote) state = 'time_off';
      items.push({
        ...c,
        state,
        source: 'cover',
        closureTitle: state === 'closed' ? closureTitle : null,
        timeOffNote: state === 'time_off' ? toNote.note || null : null,
      });
    }

    if (items.length === 0) continue;
    items.sort((a, b) => a.timeMinutes - b.timeMinutes || a.label.localeCompare(b.label));
    upcoming.push({
      date,
      weekday: wd,
      dayName: DAY_NAMES[wd],
      isToday: date === today,
      isTomorrow: date === tomorrow,
      closure: closureTitle,
      timeOff: toNote ? { from: toNote.from, to: toNote.to, note: toNote.note || '' } : null,
      items,
    });
  }

  // Summary metrics
  const weekEnd = addDays(today, 6 - weekdayOf(today)); // Saturday of the current Sun–Sat work week
  let thisWeekClasses = 0;
  let thisWeekMinutes = 0;
  let next4WeeksClasses = 0;
  let next4WeeksMinutes = 0;
  let timeOffAffectedClasses = 0;
  let closedClasses = 0;
  let nextClass = null;

  for (const d of upcoming) {
    for (const it of d.items) {
      if (it.state === 'scheduled') {
        if (!nextClass) {
          nextClass = {
            date: d.date,
            dayName: d.dayName,
            isToday: d.isToday,
            isTomorrow: d.isTomorrow,
            ...it,
          };
        }
        next4WeeksClasses++;
        next4WeeksMinutes += it.durationMinutes;
        if (d.date <= weekEnd) {
          thisWeekClasses++;
          thisWeekMinutes += it.durationMinutes;
        }
      } else if (it.state === 'time_off') {
        timeOffAffectedClasses++;
      } else if (it.state === 'closed') {
        closedClasses++;
      }
    }
  }

  const closuresInWindow = [...closureMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, title]) => ({ date, title }));

  return {
    tz,
    today,
    days,
    matched,
    profile: safeProfile,
    nextClass,
    summary: {
      weeklyClasses: dedupedWeekly.length,
      weeklyMinutes: dedupedWeekly.reduce((acc, w) => acc + w.durationMinutes, 0),
      thisWeekClasses,
      thisWeekMinutes,
      next4WeeksClasses,
      next4WeeksMinutes,
      timeOffAffectedClasses,
      closedClasses,
    },
    weekly: dedupedWeekly,
    upcoming,
    closuresInWindow,
    calendarStatus,
  };
}

/**
 * Factory wired with read-only Airtable client, closures reader, own time-off reader, and payName lookup.
 */
export function createContractorClasses({
  client,
  closures,
  contractorTimeOff,
  payNameForCoach,
  today,
  tz = 'Pacific/Honolulu',
  defaultClassMinutes = 55,
}) {
  return {
    async forCoach(coach) {
      const t = today();
      const windowEnd = addDays(t, CONTRACTOR_CLASSES_DAYS - 1);

      const [enr, cal, myTimeOff, payName] = await Promise.all([
        client.generatorEnrollments(),
        closures?.list ? closures.list(t, windowEnd).catch(() => null) : Promise.resolve(null),
        contractorTimeOff?.mine ? contractorTimeOff.mine(coach.key).catch(() => []) : Promise.resolve([]),
        payNameForCoach ? payNameForCoach(coach).catch(() => null) : Promise.resolve(null),
      ]);

      const enrollments = enr?.records || [];
      const staffIds = new Set();
      if (coach.staffId && isRecId(coach.staffId)) staffIds.add(coach.staffId);
      for (const e of enrollments) {
        const f = e?.fields || {};
        if (!isStaffEnrollment(textOf(f[GEN_ENR.status]), textOf(f[GEN_ENR.defaultDetail]))) continue;
        for (const sid of idsOf(f[GEN_ENR.student])) staffIds.add(sid);
      }

      const profiles = staffIds.size && client.staffProfiles ? await client.staffProfiles([...staffIds]) : [];
      const profile = matchStaffProfile(coach, payName, profiles);

      // Load any one-off upcoming Current_Attendances rows for this exact coach (optional, read-only)
      let upcomingRows = [];
      if (profile && client.upcomingStudentRows) {
        const fragment = (profile.name || profile.firstName || '').replace(/[\\"]/g, '').trim();
        if (fragment) {
          const r = await client.upcomingStudentRows(fragment, t, windowEnd).catch(() => ({ records: [] }));
          upcomingRows = r?.records || [];
        }
      }

      // Collect class IDs only for this coach's enrollments + upcoming rows
      const classIds = new Set();
      if (profile) {
        for (const e of enrollments) {
          const f = e?.fields || {};
          if (!idsOf(f[GEN_ENR.student]).includes(profile.id)) continue;
          if (!isStaffEnrollment(textOf(f[GEN_ENR.status]), textOf(f[GEN_ENR.defaultDetail]))) continue;
          for (const cid of idsOf(f[GEN_ENR.classLink])) classIds.add(cid);
        }
        for (const r of upcomingRows) {
          const f = r?.fields || {};
          if (!idsOf(f[F.student]).includes(profile.id)) continue;
          for (const cid of idsOf(f[F.classLink])) classIds.add(cid);
        }
      }

      const classIdList = [...classIds];
      const classesById = classIdList.length
        ? client.clockClassInfo
          ? await client.clockClassInfo(classIdList)
          : await client.classInfo(classIdList)
        : new Map();

      return {
        status: 200,
        body: buildContractorClasses({
          coach,
          profile,
          enrollments,
          classesById,
          upcomingRows,
          closures: cal || [],
          timeOffNotes: myTimeOff || [],
          today: t,
          tz,
          days: CONTRACTOR_CLASSES_DAYS,
          defaultClassMinutes,
          calendarStatus: cal ? 'ok' : 'not_configured',
        }),
      };
    },
  };
}
