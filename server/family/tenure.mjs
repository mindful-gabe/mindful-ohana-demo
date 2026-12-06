const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Server copy of src/family/domain.ts tenure() and memberSince() (a test keeps them equal).
export function tenure(firstDay, today) {
  if (!firstDay || !/^\d{4}-\d{2}-\d{2}/.test(firstDay) || firstDay.slice(0, 10) > today) return null;
  const [fy, fm, fd] = firstDay.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let total = (ty - fy) * 12 + (tm - fm);
  if (td < fd) total -= 1;
  total = Math.max(0, total);
  const years = Math.floor(total / 12);
  const months = total % 12;
  if (total === 0) return { years: 0, months: 0, short: 'New this month', long: 'New this month' };
  const s = [];
  const l = [];
  if (years) (s.push(`${years}y`), l.push(`${years} year${years === 1 ? '' : 's'}`));
  if (months) (s.push(`${months}mo`), l.push(`${months} month${months === 1 ? '' : 's'}`));
  return { years, months, short: s.join(', '), long: l.join(', ') };
}

/** SOP rule 8 tenure wording: "Member since 2024 (2 yrs 3 mo)", under 1 yr: "Member since Aug 2026 (3 mo)", new this week: "New member". */
export function memberSince(firstDay, today) {
  if (!firstDay || !/^\d{4}-\d{2}-\d{2}/.test(firstDay) || firstDay.slice(0, 10) > today) return null;
  const start = firstDay.slice(0, 10);
  const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400_000);
  if (days < 7) return 'New member';
  const [fy, fm] = start.split('-').map(Number);
  const t = tenure(start, today);
  if (!t) return null;
  if (t.years === 0) return t.months === 0 ? `Member since ${MON[fm - 1]} ${fy} (< 1 mo)` : `Member since ${MON[fm - 1]} ${fy} (${t.months} mo)`;
  const yr = `${t.years} ${t.years === 1 ? 'yr' : 'yrs'}`;
  return t.months ? `Member since ${fy} (${yr} ${t.months} mo)` : `Member since ${fy} (${yr})`;
}
