// Contractor app part 3 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): read-only pay history across past months & weeks.
// Reuses the payroll ledger's own per-shift roundedMinutes & payCents (never re-computes pay maths). Strictly read-only:
// never writes Blobs or Airtable, never sends or exports anything. Each coach sees only their own data (personal passcode).

const YEAR_RE = /^\d{4}$/;

export function dateInTz(ms, tz = 'Pacific/Honolulu') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

function weekStart(ymd) {
  const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return addDays(ymd, -dow);
}

/** Summarize an array of server-computed shift views (voided shifts are ignored). */
export function summarizeShifts(views) {
  let roundedMinutes = 0;
  let payCents = 0;
  let shifts = 0;
  let standardMinutes = 0;
  let standardPayCents = 0;
  let eventMinutes = 0;
  let eventPayCents = 0;
  let notCounted = 0;
  for (const v of views) {
    if (v.status === 'voided') continue;
    if (v.counted) {
      shifts++;
      roundedMinutes += v.roundedMinutes;
      payCents += v.payCents;
      if (v.payType === 'Event') {
        eventMinutes += v.roundedMinutes;
        eventPayCents += v.payCents;
      } else {
        standardMinutes += v.roundedMinutes;
        standardPayCents += v.payCents;
      }
    } else {
      notCounted++;
    }
  }
  return {
    roundedMinutes,
    hours: Math.round((roundedMinutes / 60) * 100) / 100,
    payCents,
    shifts,
    standardMinutes,
    standardPayCents,
    eventMinutes,
    eventPayCents,
    notCounted,
  };
}

/** Which YYYY-MM months to read (newest first) for either rolling 12 months (yearParam=null) or a calendar year. */
export function historyMonthsFor(nowMs, tz, yearParam = null) {
  const today = dateInTz(nowMs, tz);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const availableYears = [currentYear, currentYear - 1];
  if (yearParam == null || yearParam === '') {
    const months = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(Date.UTC(currentYear, currentMonth - 1 - i, 1));
      months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    return { ok: true, year: null, currentYear, availableYears, months };
  }
  const raw = String(yearParam).trim();
  if (!YEAR_RE.test(raw)) return { ok: false, error: 'bad_query' };
  const year = Number(raw);
  if (!availableYears.includes(year)) return { ok: false, error: 'bad_query' };
  const lastMonth = year === currentYear ? currentMonth : 12;
  const months = [];
  for (let m = lastMonth; m >= 1; m--) {
    months.push(`${year}-${String(m).padStart(2, '0')}`);
  }
  return { ok: true, year, currentYear, availableYears, months };
}

/**
 * Build the read-only pay history payload from server-computed shift views across multiple months.
 * Sunday–Saturday work weeks are stitched seamlessly across month boundaries within the loaded window.
 */
export function buildPayHistory({ byMonth, tz, roundMinutes, minShiftMinutes, me, rate, year, currentYear, availableYears }) {
  const orderedMonths = byMonth.map((m) => m.month);
  const newestMonth = orderedMonths[0] || '';
  const oldestMonth = orderedMonths[orderedMonths.length - 1] || '';

  const months = byMonth.map((m) => ({ month: m.month, ...summarizeShifts(m.shifts) }));

  // Stitch non-voided shifts across month boundaries into full Sunday–Saturday work weeks.
  const seen = new Set();
  const allViews = [];
  const weekBuckets = new Map();
  for (const m of byMonth) {
    for (const s of m.shifts) {
      if (s.status === 'voided' || seen.has(s.id)) continue;
      seen.add(s.id);
      allViews.push(s);
      const day = dateInTz(Date.parse(s.inAt), tz);
      const start = weekStart(day);
      const end = addDays(start, 6);
      const list = weekBuckets.get(start) ?? { start, end, shifts: [] };
      list.shifts.push(s);
      weekBuckets.set(start, list);
    }
  }

  const weeks = [...weekBuckets.values()]
    .sort((a, b) => b.start.localeCompare(a.start))
    .map((w) => ({
      start: w.start,
      end: w.end,
      partial: (oldestMonth !== '' && w.start.slice(0, 7) < oldestMonth) || (newestMonth !== '' && w.end.slice(0, 7) > newestMonth),
      ...summarizeShifts(w.shifts),
    }));

  const totals = summarizeShifts(allViews);

  let ytd = null;
  if (year === null || year === currentYear) {
    const prefix = `${currentYear}-`;
    const ytdViews = byMonth.filter((m) => m.month.startsWith(prefix)).flatMap((m) => m.shifts);
    ytd = { year: currentYear, ...summarizeShifts(ytdViews) };
  }

  return {
    tz,
    roundMinutes,
    minShiftMinutes,
    currentYear,
    availableYears,
    year,
    months,
    weeks,
    totals,
    ytd,
    me,
    rate,
  };
}

/** Factory wired with payrollRoutes.readCoachHistory, now() and timezone. */
export function createContractorPayHistory({ readCoachHistory, now, tz = 'Pacific/Honolulu' }) {
  return {
    async forCoach(coach, yearParam = null) {
      const plan = historyMonthsFor(now(), tz, yearParam);
      if (!plan.ok) return { status: 400, error: plan.error };
      const data = await readCoachHistory(coach, plan.months);
      return {
        status: 200,
        body: buildPayHistory({
          ...data,
          year: plan.year,
          currentYear: plan.currentYear,
          availableYears: plan.availableYears,
        }),
      };
    },
  };
}
