export function ageFromBirthdate(date: string | null, today: string) {
  if (!date || date > today || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { age: null, birthMonth: null, dobMissing: true };
  const stamp = Date.parse(date);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== date) {
    return { age: null, birthMonth: null, dobMissing: true };
  }
  const [year, month, day] = date.split('-').map(Number);
  const [currentYear, currentMonth, currentDay] = today.split('-').map(Number);
  const beforeBirthday = currentMonth < month || (currentMonth === month && currentDay < day);
  return { age: currentYear - year - Number(beforeBirthday), birthMonth: date.slice(0, 7), dobMissing: false };
}
