// v1.9.7: Office "Print / export" for Renee. Pure helpers that turn data Office ALREADY loaded into CSV files and a
// printable day sheet. No phones, no billing IDs, no notes; nothing is fetched, written or sent.
import type { MembershipView, Attention } from './memberships';
import { STAGE_LABEL, type DueBucket, type Stage } from './pipeline';
import type { WalkInCard } from './walkIns';
import { SUGGESTION_LABEL } from './walkIns';

/** One CSV cell. Quotes when needed; a leading = + - @ (or tab/CR) gets a ' so spreadsheets never run it as a formula. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** RFC 4180-style CSV with CRLF line ends and a UTF-8 BOM (so Excel/Numbers read "—" and "ā" correctly). */
export function toCsv(rows: unknown[][]): string {
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
const num = (n: number | null | undefined) => (n == null ? '' : String(n));

export interface FollowupLike {
  item: { name: string; warmth: string | null; leadSource: string | null; lastActionType: string | null; lastActionOn: string | null; actionNeeded: string | null; actionNeededBy: string | null; trialDate: string | null };
  stage: Stage;
  cadence: { due: string | null; why: string };
  bucket: DueBucket;
}
const BUCKET: Record<DueBucket, string> = { overdue: 'Overdue', today: 'Due today', upcoming: 'Coming up', later: 'Later', none: 'Nothing planned' };

export function followupsCsv(rows: FollowupLike[]): string {
  return toCsv([
    ['Name', 'When', 'Next follow-up', 'Stage', 'Warmth', 'Lead source', 'Trial date', 'Last action', 'Last action on', 'Action needed', 'Action needed by', 'Why'],
    ...rows.map((r) => [r.item.name, BUCKET[r.bucket], r.cadence.due ?? '', STAGE_LABEL[r.stage], r.item.warmth ?? '', r.item.leadSource ?? '', r.item.trialDate ?? '', r.item.lastActionType ?? '', r.item.lastActionOn ?? '', r.item.actionNeeded ?? '', r.item.actionNeededBy ?? '', r.cadence.why]),
  ]);
}

const studentsOf = (v: MembershipView) => v.students.map((s) => s.name || [s.first, s.last].filter(Boolean).join(' ')).join('; ');

export function membershipsCsv(views: MembershipView[]): string {
  return toCsv([
    ['Family', 'Students', 'Membership', 'Plan', 'Status', 'Monthly rate', 'List rate', 'Scholarship $/mo', 'Discounts', 'Billing system', 'Start', 'End', 'rate_check', 'members_check', 'Unusual'],
    ...views.map((v) => [v.familyLabel, studentsOf(v), v.m.name, v.m.plan ?? '', v.m.status ?? '', num(v.m.monthlyRate), num(v.m.listRate), v.scholarship == null ? 'unknown (no list rate)' : num(v.scholarship || null), v.m.discounts.join('; '), v.m.billingSystem ?? '', v.m.startDate ?? '', v.m.endDate ?? '', v.m.rateCheck ?? '', v.m.membersCheck ?? '', v.unusual ?? '']),
  ]);
}

/** Needs attention as one flat list: what, who, plan, rate. The expected "enrollment rates missing" group is included, labelled. */
export function attentionCsv(a: Attention): string {
  const rows: unknown[][] = [['Group', 'Issue', 'Family', 'Students', 'Plan', 'Monthly rate']];
  const add = (group: string, issue: string, v: MembershipView) => rows.push([group, issue, v.familyLabel, studentsOf(v), v.m.plan ?? v.m.name, num(v.m.monthlyRate)]);
  for (const g of a.rateWarnings) for (const v of g.rows) add('Rate check', g.check, v);
  for (const v of a.membersWarnings) add('Members check', v.m.membersCheck ?? '', v);
  for (const v of a.unusual) add('Unusual rate', v.unusual ?? '', v);
  for (const e of a.unbilled) rows.push(['Billable enrollment, no membership', e.membershipCheck ?? '', '', e.student?.name ?? [e.student?.first, e.student?.last].filter(Boolean).join(' '), e.className ?? '', '']);
  for (const g of a.expected) for (const v of g.rows) add('Expected for now', g.check, v);
  for (const g of a.rateInfo) for (const v of g.rows) add('Not checked (info)', g.check, v);
  return toCsv(rows);
}

export function walkInsCsv(cards: WalkInCard[], status: (key: string) => string): string {
  return toCsv([
    ['Date', 'Name', 'Class', 'Detail', 'Present', 'Suggested', 'History', 'Airtable change (by hand)', 'Renee'],
    ...cards.map((c) => [c.date, c.name, c.classLabel, c.rows.map((r) => r.detail ?? '').join('; '), c.rows.some((r) => r.present) ? 'yes' : c.rows.every((r) => r.absent) ? 'absent' : 'not marked', SUGGESTION_LABEL[c.suggestion.kind], c.history, c.suggestion.airtable.join(' | '), status(c.key)]),
  ]);
}

/** "mima-office-memberships-2026-11-18.csv" (safe characters only). */
export function csvName(what: string, date: string): string {
  return `mima-office-${what.replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}-${date.replace(/[^0-9-]/g, '')}.csv`;
}

