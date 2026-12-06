import { useEffect } from 'preact/hooks';
import { api, ApiError, NetworkError } from '../api';
import { lockoutMessage } from '../api/lockout';
import { adminToken, officeAdminSession } from '../state/adminSession';
import {
  officeData,
  officeLeave,
  officeLoading,
  officeStatus,
  refreshOffice,
  startOfficeInAdmin,
} from '../state/office';
import { OfficeTabBody } from '../ui/Office';
import { OfficePrintButton } from '../ui/OfficePrint';
import { PinPad } from '../ui/PinPad';
import {
  DIRECT_OFFICE_META,
  DIRECT_OFFICE_TAB_MAP,
  type DirectOfficeDestination,
} from './adminHomeModel';
import { PayHoursGate } from './PayHoursGate';
import { useOfficeFromSession } from './officeAutoUnlock';
import { clearOfficeLock, useOfficeSession } from './officeSession';
import type { AdminSession } from './api';

/**
 * Direct Office screen wrapper inside Admin (:
 * Renders one destination at a time without the legacy nested Office tab strip.
 * Pay & hours always goes through PayHoursGate (Gabe & Renee only, fresh PIN required).
 */
export function AdminOfficeScreen({
  screen,
  session,
  onBack,
  onLeave,
}: {
  screen: DirectOfficeDestination;
  session: AdminSession;
  onBack: () => void;
  onLeave?: () => void;
}) {
  const meta = DIRECT_OFFICE_META[screen];
  const { warn, lockedNote } = useOfficeSession();
  const isPay = screen === 'office-pay';
  const unlocked = !!adminToken();

  useEffect(() => {
    officeLeave.value = onLeave ?? null;
    return () => {
      officeLeave.value = null;
    };
  }, [onLeave]);

  // Pay & hours never auto-unlocks from an existing session; it always requires a fresh PIN via PayHoursGate.
  const auto = useOfficeFromSession(isPay ? undefined : session.personalToken, {
    skip: isPay || !!lockedNote,
    onUnlocked: startOfficeInAdmin,
  });

  useEffect(() => {
    if (!isPay && unlocked && meta.needsOfficeData && !officeData.value && !officeLoading.value) {
      void refreshOffice();
    }
  }, [isPay, unlocked, meta.needsOfficeData]);

  const pinsOnly = !!officeStatus.value?.pinsOnly && !officeStatus.value?.enabled;

  return (
    <section class="mima-admin-office-direct" aria-label={meta.label} data-direct-office-screen={screen}>
      <div class="mima-admin-section-heading mima-admin-office-direct-head">
        <div class="mima-admin-office-direct-title">
          <button type="button" class="mima-admin-home-back" onClick={onBack}>
            <span aria-hidden="true">‹</span> Admin home
          </button>
          <div>
            <h2>{meta.label}</h2>
            <p class="mima-admin-home-lede">{meta.detail}</p>
          </div>
        </div>
        {!isPay && unlocked && !pinsOnly && (
          <div class="mima-admin-office-direct-actions">
            <OfficePrintButton />
            <button
              type="button"
              disabled={officeLoading.value}
              onClick={() => void refreshOffice()}
            >
              {officeLoading.value ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        )}
      </div>

      {isPay ? (
        <PayHoursGate session={session} onBack={onBack} />
      ) : !unlocked && auto === 'trying' ? (
        <section class="mima-admin-office-unlock" aria-label={`Opening ${meta.label}`}>
          <p role="status" class="pin-status">
            <span class="pin-spinner" aria-hidden="true" /> Opening {meta.label}…
          </p>
        </section>
      ) : unlocked ? (
        <>
          {warn && (
            <div class="mima-admin-office-warn" role="status">
              Admin settings lock in under a minute unless you keep using them.
            </div>
          )}
          <OfficeTabBody tab={DIRECT_OFFICE_TAB_MAP[screen]} />
        </>
      ) : (
        <section class="mima-admin-office-unlock" aria-label={`Unlock ${meta.label}`}>
          {lockedNote && <p class="mima-admin-office-locked" role="alert">{lockedNote}</p>}
          <p>Gabe or Renee: enter your own PIN (or the Admin PIN) to open {meta.label}.</p>
          <PinPad
            alpha
            title="Your PIN for Admin"
            maxLength={8}
            onSubmit={async (pin) => {
              try {
                const fresh = await api.auth(pin, 'admin', { personal: session.personalToken ?? null });
                if (fresh.role !== 'admin') return { ok: false, message: 'Admin is limited to Gabe and Renee.' };
                officeAdminSession.value = fresh;
                clearOfficeLock();
                await startOfficeInAdmin();
                return { ok: true };
              } catch (e) {
                if (e instanceof NetworkError) return { ok: false, message: 'No wifi: unlocking Admin needs the internet.' };
                if (e instanceof ApiError && e.status === 429) return { ok: false, message: lockoutMessage(e) };
                if (e instanceof ApiError && (e.code === 'admin_limited' || e.code === 'must_change')) return { ok: false, message: e.message };
                return { ok: false, message: "That PIN isn't right." };
              }
            }}
          />
        </section>
      )}
    </section>
  );
}
