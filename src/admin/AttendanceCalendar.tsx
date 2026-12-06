import { formatAdminDate } from './adminDates';
import { useState } from 'preact/hooks';
import type { AdminSessionDate } from './types';

const colors = ['#2065a6', '#17803d', '#9f4779', '#7155b1', '#a85716', '#287a83', '#b44939', '#51545e'];
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayNames = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function AttendanceCalendar({ sessions }: { sessions: AdminSessionDate[] }) {
  const years = [...new Set(sessions.map(({ date }) => date.slice(0, 4)))].sort().reverse();
  const [selectedYear, setYear] = useState(years[0]);
  const [selectedDay, setDay] = useState<string>();
  const [selectedMonth, setMonth] = useState<number>();
  if (!years.length) return <p class="mima-admin-empty">No attended sessions on file.</p>;
  const year = years.includes(selectedYear) ? selectedYear : years[0];
  const classes = [...new Map(sessions.map((session) => [session.classId, session.className])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const colorByClass = new Map(classes.map(([id], index) => [id, colors[index] ?? `hsl(${Math.round(index * 137.5) % 360}, 64%, 30%)`]));
  const yearSessions = sessions.filter((session) => session.date.startsWith(year));
  const dates = new Map<string, AdminSessionDate[]>();
  for (const session of yearSessions) {
    const list = dates.get(session.date) ?? [];
    list.push(session);
    dates.set(session.date, list);
  }
  const yearClasses = new Set(yearSessions.map((session) => session.classId));
  const latest = yearSessions.reduce((date, session) => session.date > date ? session.date : date, '');
  const month = selectedMonth ?? (latest ? Number(latest.slice(5, 7)) - 1 : 0);
  const offset = (new Date(Date.UTC(Number(year), month, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(Number(year), month + 1, 0)).getUTCDate();
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const monthSessions = yearSessions.filter(({ date }) => date.startsWith(prefix));
  const visibleSessions = selectedDay ? dates.get(selectedDay) ?? [] : monthSessions;
  return (
    <>
      <div class="mima-admin-actions">
        <label>Year <select value={year} onChange={(event) => { setYear(event.currentTarget.value); setMonth(undefined); setDay(undefined); }}>
          {years.map((entry) => <option key={entry}>{entry}</option>)}
        </select></label>
        <label>Month <select value={month} onChange={(event) => { setMonth(Number(event.currentTarget.value)); setDay(undefined); }}>
          {months.map((entry, index) => <option key={entry} value={index}>{entry}</option>)}
        </select></label>
        <span>{sessions.length} all-time · {yearSessions.length} in {year}</span>
      </div>
      <ul class="mima-admin-legend" aria-label="Class colors">
        {classes.filter(([id]) => yearClasses.has(id)).map(([id, name]) => (
          <li key={id ?? 'unknown'}><span style={{ background: colorByClass.get(id) }} />{name}</li>
        ))}
      </ul>
      <div class="mima-admin-calendar">
        <div class="mima-admin-month" role="group" aria-label={`${months[month]} ${year} attendance calendar`}>
          <div class="mima-admin-days">
            {dayNames.map((name, weekday) => <span key={weekday} class="mima-admin-weekday" aria-hidden="true">{name}</span>)}
            {Array.from({ length: offset }, (_, slot) => <span key={`blank-${slot}`} />)}
            {Array.from({ length: days }, (_, slot) => {
              const day = slot + 1;
              const date = prefix + String(day).padStart(2, '0');
              const matches = dates.get(date);
              if (!matches) return <span key={day} class="mima-admin-day" aria-hidden="true">{day}</span>;
              const stops = matches.map((session, i) => `${colorByClass.get(session.classId)} ${i / matches.length * 100}% ${(i + 1) / matches.length * 100}%`);
              const label = `${formatAdminDate(date)} · ${matches.map((session) => session.className).join(', ')}`;
              return (
                <button type="button" key={day} class="mima-admin-day"
                  style={{ background: stops.length === 1 ? colorByClass.get(matches[0].classId) : `linear-gradient(135deg, ${stops.join(',')})` }}
                  title={label} aria-label={label} aria-pressed={selectedDay === date} onClick={() => setDay(date === selectedDay ? undefined : date)}>
                  {day}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {visibleSessions.length ? <details key={selectedDay ?? prefix} open={!!selectedDay || undefined}>
        <summary>{selectedDay ? `Sessions on ${formatAdminDate(selectedDay)}` : `Sessions in ${months[month]} ${year}`} ({visibleSessions.length})</summary>
        <ul>{visibleSessions.map((session) => <li key={`${session.date}:${session.classId}`}><time dateTime={session.date}>{formatAdminDate(session.date)}</time> · {session.className}</li>)}</ul>
      </details> : <p class="mima-admin-empty" role="status">No attended sessions in {months[month]} {year}.</p>}
    </>
  );
}
