import { v15 } from '../config/v15';
// v1.5.0-dev:
// the Membership pane in Coach view and the pop-up that lists every enrollment
// under the student's one active membership, siblings included, with the
// current enrollment highlighted. TEST data only.
import { useState } from 'preact/hooks';
import { api, type MembershipDetail, type MembershipEnrollment } from '../api';
import { isCurrentlyPaused } from '../domain/attendanceRate';
import { formatShortDayYear, todayInStudioTz } from '../domain/dates';
import {
  enrollmentDateFacts,
  formatMembershipStart,
  formatWeekType,
  isWaitlisted,
  nextCycleStart,
} from '../domain/membership';
import { formatUsd } from '../domain/storeCatalog';
import { useDetail } from './DetailViews';
import { CloseIcon } from './icons';

export const membershipCache = new Map<string, MembershipDetail>();

export function useMembership(rowId: string) {
  // v1.5.1-dev: no request at all while the Membership feature flag is off (no live route yet).
  return useDetail(rowId, (id) => (v15.features.membership ? api.getMembership(id) : Promise.resolve(null as unknown as MembershipDetail)), membershipCache);
}

function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] ?? full;
}

function joinNames(names: string[]): string {
  const f = names.map(firstName);
  if (f.length <= 1) return f.join('');
  return `${f.slice(0, -1).join(', ')} & ${f[f.length - 1]}`;
}

/** Status tags for one enrollment record. */
export function enrollmentTags(e: MembershipEnrollment, today: string): { label: string; tone: 'calm' | 'alert' | 'wait' | 'new' }[] {
  const out: { label: string; tone: 'calm' | 'alert' | 'wait' | 'new' }[] = [];
  if (isWaitlisted(e.status)) {
    out.push({ label: 'WAITLISTED', tone: 'wait' });
    return out;
  }
  out.push({ label: e.enrollmentType.toUpperCase(), tone: 'calm' });
  if (e.kind === 'switch') out.push({ label: 'CLASS SWITCH', tone: 'new' });
  if (e.startDate && e.startDate > today) out.push({ label: 'STARTS LATER', tone: 'new' });
  if (/switching soon/i.test(e.status)) out.push({ label: 'SWITCHING SOON', tone: 'alert' });
  if (/cancelling soon/i.test(e.status)) out.push({ label: 'CANCELLING SOON', tone: 'alert' });
  if (isCurrentlyPaused(today, { pauses: e.pauses, status: e.status })) out.push({ label: 'PAUSED', tone: 'alert' });
  return out;
}

function rateLine(e: MembershipEnrollment): string | null {
  const r = e.attendanceRate;
  if (!r || !r.possible) return null;
  return `${r.percent}% (${r.attended} of ${r.possible})`;
}

export function MembershipCard({ detail, onOpen }: { detail: MembershipDetail; onOpen?: () => void }) {
  const m = detail.membership;
  if (!m) return <div class="membership-card membership-card--none">No active membership on file.</div>;
  const next = nextCycleStart(m.weekType, todayInStudioTz());
  const body = (
    <>
      <div class="membership-card__eyebrow">{formatWeekType(m.weekType)}</div>
      <div class="membership-card__plan">{m.planName}</div>
      <div class="membership-card__line">{formatMembershipStart(m.startDate)}</div>
      <div class="membership-card__line">
        {m.priceCents != null ? `${formatUsd(m.priceCents)}/mo · ` : ''}Next cycle starts {formatShortDayYear(next)}
      </div>
      <div class="membership-card__covers">Covers {joinNames(m.memberNames)}</div>
      {m.externalBillingId && <div class="membership-card__id">Billing ID {m.externalBillingId}</div>}
    </>
  );
  return onOpen ? (
    <button type="button" class="membership-card membership-card--button" onClick={onOpen} aria-label="Open membership: every enrollment">
      <div>{body}</div>
      <span class="membership-card__chev" aria-hidden="true">›</span>
    </button>
  ) : (
    <div class="membership-card">
      <div>{body}</div>
    </div>
  );
}

export function EnrollmentRecord({ e, current, showPauses }: { e: MembershipEnrollment; current?: boolean; showPauses?: boolean }) {
  const today = todayInStudioTz();
  const tags = enrollmentTags(e, today);
  const rate = rateLine(e);
  const [pausesOpen, setPausesOpen] = useState(!!showPauses);
  const paused = isCurrentlyPaused(today, { pauses: e.pauses, status: e.status });
  return (
    <div class={`mrec ${current ? 'mrec--current' : ''} ${isWaitlisted(e.status) ? 'mrec--wait' : ''}`} data-enrollment={e.id}>
      <div class="mrec__head">
        <div>
          <div class="mrec__class">{e.classLabel}</div>
          {rate && <div class="mrec__rate">{rate}</div>}
        </div>
        <div class="mrec__tags">
          {tags.map((t) => (
            <span key={t.label} class={`mtag mtag--${t.tone}`}>
              {t.label}
            </span>
          ))}
          {current && <span class="mtag mtag--this">THIS CLASS</span>}
        </div>
      </div>
      <div class="mrec__facts">
        {enrollmentDateFacts(e).map((f) => (
          <span key={f.label} class="mrec__fact">
            <b>{f.label}</b> {f.value}
          </span>
        ))}
      </div>
      {e.notes && (
        <div class="mrec__notes">
          <b>Notes</b> {e.notes}
        </div>
      )}
      {paused && e.pauses.length > 0 && (
        <div class="mrec__pause">
          {pausesOpen ? (
            e.pauses.map((p) => (
              <span key={`${p.start}-${p.end}`} class="mrec__fact">
                <b>Pause</b> {formatShortDayYear(p.start)} – {formatShortDayYear(p.end)}
              </span>
            ))
          ) : (
            <button type="button" class="outline-btn outline-btn--sm" onClick={() => setPausesOpen(true)}>
              See Pause Start and End Dates
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The Membership pane in Coach view: the card, then this student's enrollment records. */
export function MembershipPane({ detail, offline, onOpenPopup }: { detail: MembershipDetail | null; offline: boolean; onOpenPopup?: () => void }) {
  if (!detail) return <div class="enroll-empty">{offline ? 'Membership loads when online.' : 'Loading…'}</div>;
  const mine = detail.enrollments.filter((e) => e.studentId === detail.studentId);
  const who = mine[0]?.studentName ?? detail.membership?.memberNames[0] ?? '';
  return (
    <div class="coach-tools">
      <MembershipCard detail={detail} onOpen={detail.membership && onOpenPopup ? onOpenPopup : undefined} />
      {mine.length > 0 && (
        <div class="mrec-list">
          <div class="section-label">{firstName(who).toUpperCase()}'S ENROLLMENTS</div>
          {mine.map((e) => (
            <EnrollmentRecord key={e.id} e={e} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Pop-up: every enrollment under the membership, grouped by student, current one highlighted. */
export function MembershipPopup({ detail, onClose }: { detail: MembershipDetail; onClose: () => void }) {
  const groups: { studentId: string; name: string; list: MembershipEnrollment[] }[] = [];
  for (const e of detail.enrollments) {
    let g = groups.find((x) => x.studentId === e.studentId);
    if (!g) groups.push((g = { studentId: e.studentId, name: e.studentName, list: [] }));
    g.list.push(e);
  }
  return (
    <div class="modal-wrap scrim--dim" onClick={onClose}>
      <div class="sheet membership-popup" role="dialog" aria-label="Membership" onClick={(ev) => ev.stopPropagation()}>
        <div class="membership-popup__head">
          <h2>Membership</h2>
          <button class="icon-btn" onClick={onClose} aria-label="Close membership">
            <CloseIcon size={14} />
          </button>
        </div>
        <div class="membership-popup__body">
          <MembershipCard detail={detail} />
          {groups.map((g) => (
            <div key={g.studentId} class="mrec-list">
              <div class="section-label">{g.name.toUpperCase()}</div>
              {g.list.map((e) => (
                <EnrollmentRecord key={e.id} e={e} current={e.id === detail.currentEnrollmentId} showPauses />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
