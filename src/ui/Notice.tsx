// Coach notice: a discreet "🔒 N roster changes" pill (count only, no names).
// Tapping always asks for the 4-digit Coach PIN; only then does the proxy return
// the list. A failed or cancelled PIN leaves it closed; closing it locks it again.
import { StaffBar } from './CoachClock';
import { signal } from '@preact/signals';
import { api, NetworkError, type RosterChangeItem } from '../api';
import { activeClass, noticeOpen, requestPin, selectedDate, showToast } from '../state/store';
import { CloseIcon, LockIcon } from './icons';
import { coachToolsVisible } from '../state/rosterMode';
import { v15 } from '../config/v15';

const noticeItems = signal<RosterChangeItem[] | null>(null);

async function openNotice(classId: string) {
  const s = await requestPin('coach', 'Roster changes include names, so they stay locked. Same PIN as Share approval.', { fresh: true });
  if (!s) return;
  try {
    const list = await api.getRosterChanges(classId, selectedDate.value, s.token);
    noticeItems.value = list;
    noticeOpen.value = true;
  } catch (err) {
    showToast(err instanceof NetworkError ? 'Needs wifi to open the roster changes.' : 'Could not open the roster changes.', 'warn');
  }
}

export function NoticeRow() {
  const cls = activeClass.value;
  const count = cls?.rosterChangeCount ?? 0;
  // v1.5.0-dev: roster-change notices, the time clock, Hours and the bell are coach-only tools.
  if (!coachToolsVisible.value || v15.attendanceOnly) {
    return (
      <div class="noticerow noticerow--quiet">
        {/* Platform: the saved-copy note moved to the stale-data banner (StaleBanner.tsx). */}
      </div>
    );
  }
  return (
    <div class="noticerow">
      {count > 0 && cls && (
        <button
          class={`notice-pill ${noticeOpen.value ? 'notice-pill--open' : ''}`}
          onClick={() => void openNotice(cls.id)}
          aria-label={`${count} roster ${count === 1 ? 'change' : 'changes'}. Coach PIN required.`}
        >
          <LockIcon size={11} /> {count} roster {count === 1 ? 'change' : 'changes'}
        </button>
      )}
      <StaffBar />
    </div>
  );
}

export function NoticeOverlay() {
  const items = noticeItems.value;
  if (!noticeOpen.value || !items) return null;
  const close = () => {
    noticeOpen.value = false;
    noticeItems.value = null;
  };
  return (
    <>
      <div class="scrim scrim--dim" onClick={close} />
      <div class="sheet notice-panel" style={{ top: 'calc(env(safe-area-inset-top) + 150px)' }} role="dialog" aria-label="Roster changes">
        <div class="notice-panel__head">
          <h2>Roster changes</h2>
          <button class="icon-btn" onClick={close} aria-label="Close and lock">
            <CloseIcon size={14} />
          </button>
        </div>
        <p class="notice-panel__lede">
          Unlocked with the coach PIN (same PIN as Share approval). From enrollments, not attendance rows. Not shown on
          student cards.
        </p>
        {items.length === 0 ? (
          <p class="notice-panel__lede">No roster changes for this class right now.</p>
        ) : (
          <div class="notice-list">
            {items.map((it) => (
              <div class="notice-item" key={it.enrollmentId}>
                <div>
                  <div class="notice-item__name">{it.studentName}</div>
                  <div class={`notice-item__change notice-item__change--${it.kind}`}>{it.change}</div>
                </div>
                <div class="notice-item__date">{it.dateLabel}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
