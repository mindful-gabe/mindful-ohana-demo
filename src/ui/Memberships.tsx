// v1.9.4: Office > Memberships for Renee. READ ONLY: there are no write buttons on this screen.
// Changes to a membership are made in Airtable (Billing_Memberships), not here.
import { useEffect } from 'preact/hooks';
import {
  attentionFiltered,
  loadMemberships,
  membershipFamilies,
  membershipTotals,
  membershipsData,
  membershipsError,
  membershipsLoading,
  membershipsQuery,
  membershipsShowInactive,
  membershipsView,
  type MembershipsView,
} from '../state/memberships';
import { money, type MembershipView } from '../domain/memberships';
import { STUDIO_TZ } from '../domain/dates';

export function OfficeMemberships() {
  useEffect(() => {
    void loadMemberships();
  }, []);
  const d = membershipsData.value;
  const view = membershipsView.value;
  const a = attentionFiltered.value;
  const views: [MembershipsView, string, number][] = [
    ['members', 'Families', 0],
    ['attention', 'Needs attention', a?.count ?? 0],
    ['totals', 'Totals', 0],
  ];
  return (
    <div class="mem">
      <div class="mem__top">
        <div class="mem__views" role="tablist" aria-label="Memberships">
          {views.map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={view === k} class={`mem__view ${view === k ? 'mem__view--on' : ''}`} onClick={() => (membershipsView.value = k)}>
              {label}
              {n > 0 && <span class="office__tabcount">{n}</span>}
            </button>
          ))}
        </div>
        <input
          class="mem__search"
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="Search last name (student or guardian)"
          aria-label="Search by student or guardian last name"
          value={membershipsQuery.value}
          onInput={(e) => (membershipsQuery.value = (e.target as HTMLInputElement).value)}
        />
        <button class="msg-btn msg-btn--ghost" disabled={membershipsLoading.value} onClick={() => void loadMemberships(true)}>
          {membershipsLoading.value ? 'Loading…' : 'Reload'}
        </button>
      </div>
      <p class="office__hint">
        <b>Read only.</b> From Airtable Billing_Memberships{d ? `, read ${new Date(d.readAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ })}${STUDIO_TZ === 'Pacific/Honolulu' ? ' HST' : ''}` : ''}. To change a rate, plan or discount, edit the membership in Airtable.
      </p>
      {membershipsError.value && <div class="office__error">{membershipsError.value}</div>}
      {d && !d.complete && <div class="office__warn" role="status">Airtable had more records than this screen reads at once; some may be missing.</div>}
      {!d && membershipsLoading.value && <div class="office__empty">Loading memberships from Airtable…</div>}
      {d && view === 'members' && <Families />}
      {d && view === 'attention' && <AttentionList />}
      {d && view === 'totals' && <TotalsPanel />}
    </div>
  );
}

function Families() {
  const fams = membershipFamilies.value;
  return (
    <>
      <label class="mem__toggle">
        <input type="checkbox" checked={membershipsShowInactive.value} onChange={(e) => (membershipsShowInactive.value = (e.target as HTMLInputElement).checked)} /> Show memberships that aren't active
      </label>
      {!fams.length && <div class="office__empty">{membershipsQuery.value.trim() ? `No family with the last name "${membershipsQuery.value.trim()}".` : 'No memberships.'}</div>}
      <div class="mem__families">
        {fams.map((g) => (
          <section key={g.key} class="mem-fam">
            <header class="mem-fam__head">
              <b>{g.label}</b>
              <span class="mem-fam__sum">{money(g.monthly)}/mo</span>
            </header>
            {g.rows.map((v) => (
              <Row key={v.m.id} v={v} />
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

function Row({ v, why }: { v: MembershipView; why?: string | null }) {
  const m = v.m;
  const who = v.students.length ? v.students.map((s) => s.name || [s.first, s.last].filter(Boolean).join(' ')).join(', ') : m.name.split(/\s+[—–]\s+/).slice(0, 2).reverse().join(' ');
  return (
    <div class={`mem-row ${m.active ? '' : 'mem-row--inactive'}`}>
      <div class="mem-row__main">
        <div class="mem-row__who">{who}</div>
        <div class="mem-row__plan">{m.plan || m.name}</div>
        <div class="mem-row__badges">
          {v.badges.map((b) => (
            <span key={b.label} class={`mem-badge mem-badge--${b.kind}`}>
              {b.label}
            </span>
          ))}
          {v.unusual && <span class="mem-badge mem-badge--unusual">{v.unusual}</span>}
        </div>
        {why && <div class="mem-row__why">{why}</div>}
      </div>
      <div class="mem-row__rate">
        <b>{money(m.monthlyRate)}</b>
        <small>/mo</small>
        {m.listRate != null && m.listRate !== m.monthlyRate && <small class="mem-row__list">list {money(m.listRate)}</small>}
        {v.scholarship != null && v.scholarship > 0 && <small class="mem-row__sch">scholarship {money(v.scholarship)}</small>}
      </div>
    </div>
  );
}

function AttentionList() {
  const a = attentionFiltered.value;
  if (!a) return null;
  if (!a.count && !a.rateInfo.length && !a.expected.length) return <div class="office__empty">Nothing needs attention{membershipsQuery.value.trim() ? ' for this search' : ''}.</div>;
  return (
    <div class="mem-att">
      {a.rateWarnings.map((g) => (
        <section key={g.check} class="mem-att__group">
          <h3>
            Rate check: {g.check} <span class="office__tabcount">{g.rows.length}</span>
          </h3>
          {g.rows.map((v) => (
            <Row key={v.m.id} v={v} why={v.m.expectedRate != null ? `Expected ${money(v.m.expectedRate)}, difference ${money(v.m.rateDifference)}` : null} />
          ))}
        </section>
      ))}
      {a.membersWarnings.length > 0 && (
        <section class="mem-att__group">
          <h3>
            Members check isn't OK <span class="office__tabcount">{a.membersWarnings.length}</span>
          </h3>
          {a.membersWarnings.map((v) => (
            <Row key={v.m.id} v={v} why={v.m.membersCheck} />
          ))}
        </section>
      )}
      {a.unbilled.length > 0 && (
        <section class="mem-att__group">
          <h3>
            Billable enrollments with no membership <span class="office__tabcount">{a.unbilled.length}</span>
          </h3>
          {a.unbilled.map((e) => (
            <div key={e.id} class="mem-row">
              <div class="mem-row__main">
                <div class="mem-row__who">{e.student?.name || 'Student (name not loaded)'}</div>
                <div class="mem-row__plan">{e.className || 'Class'}</div>
                <div class="mem-row__why">
                  {e.membershipCheck || 'No membership linked'} · {e.status || 'status blank'}
                </div>
              </div>
            </div>
          ))}
        </section>
      )}
      {a.unusual.length > 0 && (
        <section class="mem-att__group">
          <h3>
            Unusual rates <span class="office__tabcount">{a.unusual.length}</span>
          </h3>
          {a.unusual.map((v) => (
            <Row key={v.m.id} v={v} />
          ))}
        </section>
      )}
      {a.expected.map((g) => (
        <details key={g.check} class="mem-att__group mem-att__group--expected">
          <summary class="mem-att__line">
            <span>
              Rate check: {g.check} — <b>{g.rows.length}</b> membership{g.rows.length === 1 ? '' : 's'}
            </span>
            <small>Expected until enrollment rates are filled in. Tap to see them.</small>
          </summary>
          {g.rows.map((v) => (
            <Row key={v.m.id} v={v} />
          ))}
        </details>
      ))}
      {a.rateInfo.length > 0 && (
        <section class="mem-att__group mem-att__group--info">
          <h3>Not checked (for your info)</h3>
          {a.rateInfo.map((g) => (
            <p key={g.check} class="office__hint">
              {g.check}: {g.rows.length} membership{g.rows.length === 1 ? '' : 's'}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}

function TotalsPanel() {
  const t = membershipTotals.value;
  return (
    <div class="mem-totals">
      <div class="mem-stat">
        <small>Active memberships</small>
        <b>{t.active}</b>
        <small>
          {t.families} famil{t.families === 1 ? 'y' : 'ies'}
          {t.inactive ? ` · ${t.inactive} not active` : ''}
        </small>
      </div>
      <div class="mem-stat">
        <small>Expected monthly (monthly_rate)</small>
        <b>{money(t.monthly)}</b>
        <small>{t.rateBlank ? `${t.rateBlank} with a blank rate (counted as $0)` : 'all active rates set'}</small>
      </div>
      <div class="mem-stat">
        <small>Scholarships per month</small>
        <b>{t.scholarship == null ? '—' : money(t.scholarship)}</b>
        <small>
          {t.scholarshipRows} scholarship{t.scholarshipRows === 1 ? '' : 's'}
          {t.scholarshipUnknown ? ` · ${t.scholarshipUnknown} blank (no list_rate)` : ''}
        </small>
      </div>
      <table class="mem-table">
        <thead>
          <tr>
            <th>Billing</th>
            <th>Active</th>
            <th>Monthly</th>
          </tr>
        </thead>
        <tbody>
          {t.byBilling.map((b) => (
            <tr key={b.system}>
              <td>{b.system}</td>
              <td>{b.count}</td>
              <td>{money(b.monthly)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
