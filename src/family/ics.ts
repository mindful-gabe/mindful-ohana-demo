// Phase 10: "Add this week to my calendar". Builds an .ics file in the browser from the week the family already
// sees on Home. Nothing is uploaded, sent or stored. Only first names, class names and times (already on screen).
import type { WeekDay, WeekItem } from './api';

/** Class length is not in the data the app can read, so every event is 45 minutes and says so. */
export const EVENT_MINUTES = 45;

/** "4pm" / "3:10pm" -> [hour, minute] (null if unknown). */
export function parseTime(t: string | null): [number, number] | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(String(t || '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'pm') h += 12;
  return [h, Number(m[2] || 0)];
}

export function esc(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** RFC 5545 folding: 75 octets, continuation lines start with a space. */
export function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** Short one-way tag so record ids never appear in the file. */
function hash(s: string): string {
  let h = 5381;
  for (const ch of s) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}
const stamp = (date: string, h: number, m: number) => `${date.replace(/-/g, '')}T${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
const WHAT: Record<WeekItem['kind'], string> = { regular: '', makeup: 'Make-up: ', trial: 'Trial: ' };
/** Only things that are still going to happen. Past, away and paused classes are left out. */
const WANTED = new Set(['scheduled', 'requested', 'confirmed']);

export function weekToIcs(days: WeekDay[], now: Date = new Date()): { text: string; count: number } {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mindful Martial Arts//Family app//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:MiMA classes this week',
    // Hawaii has no daylight saving, so one fixed offset is exact.
    'BEGIN:VTIMEZONE',
    'TZID:Pacific/Honolulu',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:-1000',
    'TZOFFSETTO:-1000',
    'TZNAME:HST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
  const dtstamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  let count = 0;
  for (const d of days) {
    if (d.closure) continue;
    for (const i of d.items) {
      const t = parseTime(i.time);
      if (!t || !WANTED.has(i.state)) continue;
      const end = t[0] * 60 + t[1] + EVENT_MINUTES;
      const status = i.state === 'requested' ? 'TENTATIVE' : 'CONFIRMED';
      const note = i.state === 'requested' ? 'Requested: the studio has not confirmed this yet. ' : '';
      lines.push(
        'BEGIN:VEVENT',
        `UID:${d.date}-${i.kind}-${hash(`${i.classId}|${i.childId || i.firstName}`)}@family.mindfulmartialarts`,
        `DTSTAMP:${dtstamp}`,
        `DTSTART;TZID=Pacific/Honolulu:${stamp(d.date, t[0], t[1])}`,
        `DTEND;TZID=Pacific/Honolulu:${stamp(d.date, Math.floor(end / 60) % 24, end % 60)}`,
        `SUMMARY:${esc(`${WHAT[i.kind]}${i.firstName}: ${i.title}`)}`,
        `DESCRIPTION:${esc(`${note}Length shown is a guess (${EVENT_MINUTES} min). Mindful Martial Arts.`)}`,
        'LOCATION:Mindful Martial Arts',
        `STATUS:${status}`,
        'END:VEVENT',
      );
      count++;
    }
  }
  lines.push('END:VCALENDAR');
  return { text: lines.map(fold).join('\r\n') + '\r\n', count };
}

export const calendarFileName = (start: string) => `mima-classes-${start}.ics`;
