// Family side of the community layer: sharing settings (default nothing), invite links, recommendation inbox,
// and verified record links for a child.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, community, type Child, type Sharing, type VerifyLink } from './api';
import { prettyDate } from './domain';
import { Toggle } from './Flows';
import { Icon } from './icons';
import { me, screen, showToast } from './store';
import { Avatar, Chip, Sheet, sortedChildren } from './ui';

const NONE: Sharing = { name: 'none', photo: false, classAndRank: false, recommend: false, reviewUrl: null };

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Link copied');
  } catch {
    showToast('Press and hold the link to copy it');
  }
}

export function SharingScreen() {
  const kids = sortedChildren(me.value!.children);
  const [map, setMap] = useState<Record<string, Sharing>>({});
  const [invite, setInvite] = useState<string | null>(null);
  const [recs, setRecs] = useState<{ id: string; studentName: string; prospectName: string; note: string; status: string }[]>([]);
  useEffect(() => {
    community.sharing().then((r) => setMap(Object.fromEntries(r.sharing.map((x) => [x.studentId, x.settings])))).catch(() => {});
    community.recommendations().then((r) => setRecs(r.requests)).catch(() => {});
  }, []);
  async function save(id: string, s: Sharing) {
    try {
      const r = await community.setSharing(id, s);
      setMap({ ...map, [id]: r.settings });
      showToast('Saved. You can change this any time.');
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : 'Please try again.');
    }
  }
  async function makeInvite() {
    try {
      setInvite((await community.referral(60)).grant.url);
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : 'Please try again.');
    }
  }
  async function answer(id: string, accept: boolean) {
    await community.answer(id, accept).catch(() => {});
    setRecs(recs.map((r) => (r.id === id ? { ...r, status: accept ? 'accepted' : 'declined' } : r)));
    showToast(accept ? 'Mahalo! The studio will introduce you.' : 'No problem. We let them know kindly.');
  }
  return (
    <div class="f-page">
      <button class="f-back" onClick={() => (screen.value = { name: 'tab' })}>
        <Icon name="back" /> Family
      </button>
      <header class="f-title">
        <h1>Who trains here</h1>
        <p class="f-muted">New families often ask, "Do we know anyone in this class?" You choose what they may see. Nothing is shared unless you turn it on, and you can turn it off any time.</p>
      </header>
      {recs.filter((r) => r.status === 'new').map((r) => (
        <section class="f-card f-card--hi" key={r.id}>
          <h2>{r.prospectName} would love a recommendation</h2>
          <p class="f-muted">About {r.studentName}'s class{r.note ? `: "${r.note}"` : '.'}</p>
          <p class="f-fine">If you say yes, the studio introduces you. Nobody sees your phone or email.</p>
          <div class="f-row-btns">
            <button class="f-btn f-btn--primary" onClick={() => answer(r.id, true)}>
              Happy to help
            </button>
            <button class="f-btn f-btn--soft" onClick={() => answer(r.id, false)}>
              Not now
            </button>
          </div>
        </section>
      ))}
      {kids.map((k) => (
        <ShareCard key={k.id} child={k} value={map[k.id] ?? NONE} onSave={(s) => save(k.id, s)} />
      ))}
      <section class="f-card">
        <h2>Invite a friend to look</h2>
        <p class="f-muted">Send a private link so a friend can see who trains here before their trial. It works once, for 1 hour after they open it.</p>
        {invite ? (
          <button class="f-linkbox" onClick={() => copy(invite)}>
            <span>{invite}</span>
            <strong>Copy</strong>
          </button>
        ) : (
          <button class="f-btn f-btn--soft" onClick={makeInvite}>
            <Icon name="account_link" size={18} /> Make an invite link
          </button>
        )}
      </section>
      <p class="f-fine f-center">Kids' details are shared only with a parent's OK. We never show ages, birthdays, phone numbers or exact schedules.</p>
    </div>
  );
}

function ShareCard({ child, value, onSave }: { child: Child; value: Sharing; onSave: (s: Sharing) => void }) {
  const [s, setS] = useState<Sharing>(value);
  useEffect(() => setS(value), [value]);
  const changed = JSON.stringify(s) !== JSON.stringify(value);
  const on = s.name !== 'none';
  const preview = s.name === 'full' ? `${child.firstName} ${child.lastName}` : s.name === 'initial' ? `${child.firstName} ${child.lastName.charAt(0)}.` : 'Hidden';
  return (
    <section class="f-card">
      <div class="f-share-head">
        <Avatar child={child} size={48} />
        <div>
          <h2>{child.firstName}</h2>
          <small class="f-muted">New families see: {preview}</small>
        </div>
      </div>
      <div class="f-seg f-seg--3">
        {(['none', 'initial', 'full'] as const).map((n) => (
          <button key={n} type="button" class={s.name === n ? 'is-on' : ''} onClick={() => setS(n === 'none' ? NONE : { ...s, name: n })}>
            {{ none: 'Nothing', initial: 'First + initial', full: 'Full name' }[n]}
          </button>
        ))}
      </div>
      {on && (
        <>
          <Toggle label="Face photo" hint="Shown small, with a watermark" on={s.photo} onChange={(v) => setS({ ...s, photo: v })} />
          <Toggle label="Class & belt" hint="Class name only, never times or ages" on={s.classAndRank} onChange={(v) => setS({ ...s, classAndRank: v })} />
          <Toggle label="Happy to give a recommendation" hint="Requests come here first; you choose" on={s.recommend} onChange={(v) => setS({ ...s, recommend: v })} />
          {s.recommend && (
            <label class="f-field">
              <span>Link to your Google review of MiMA (optional)</span>
              <input type="url" placeholder="https://g.page/…" value={s.reviewUrl ?? ''} onInput={(e) => setS({ ...s, reviewUrl: (e.target as HTMLInputElement).value || null })} />
            </label>
          )}
        </>
      )}
      {changed && (
        <button class="f-btn f-btn--primary" onClick={() => onSave(s)}>
          Save for {child.firstName}
        </button>
      )}
    </section>
  );
}

/** Verified record link for one child (school applications, alternative schools / enrichment programs). */
export function VerifySheet({ child, onClose }: { child: Child; onClose: () => void }) {
  const [recipient, setRecipient] = useState('');
  const [ttl, setTtl] = useState<'1h' | '1d' | '1w' | 'custom'>('1w');
  const [hours, setHours] = useState('48');
  const [made, setMade] = useState<string | null>(null);
  const [links, setLinks] = useState<VerifyLink[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => community.links().then((r) => setLinks(r.links.filter((l) => l.studentId === child.id))).catch(() => {});
  useEffect(() => {
    load();
  }, []);
  async function create(e: Event) {
    e.preventDefault();
    setError(null);
    try {
      const r = await community.createLink(child.id, recipient, ttl, ttl === 'custom' ? Number(hours) : undefined);
      setMade(r.url);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Please try again.');
    }
  }
  return (
    <Sheet title={`Verified record for ${child.firstName}`} onClose={onClose}>
      <div class="f-flow">
        <p class="f-muted">A private link that shows {child.firstName}'s training record with a "Verified by Mindful Martial Arts" badge — for private or alternative school applications and enrichment programs.</p>
        <ul class="f-ticks">
          <li>Attendance, belt promotions, awards{child.firstName ? ', assistant hours' : ''}</li>
          <li>Opens for one recipient only; each view is logged</li>
          <li>The clock starts when they first open it; revoke any time</li>
        </ul>
        {made ? (
          <>
            <button class="f-linkbox" onClick={() => copy(made)}>
              <span>{made}</span>
              <strong>Copy</strong>
            </button>
            <p class="f-fine">Send it to {recipient}. Anyone else who opens it after them will be told to ask you for a new one.</p>
          </>
        ) : (
          <form class="f-flow" onSubmit={create}>
            <label class="f-field">
              <span>Who is it for?</span>
              <input placeholder="e.g. Maui alternative school admissions" value={recipient} maxLength={80} onInput={(e) => setRecipient((e.target as HTMLInputElement).value)} />
            </label>
            <h3 class="f-step-title">Works for this long after it's first opened</h3>
            <div class="f-chips">
              {(['1h', '1d', '1w', 'custom'] as const).map((t) => (
                <Chip key={t} on={ttl === t} onClick={() => setTtl(t)}>
                  {{ '1h': '1 hour', '1d': '1 day', '1w': '1 week', custom: 'Custom' }[t]}
                </Chip>
              ))}
            </div>
            {ttl === 'custom' && (
              <label class="f-field f-field--short">
                <span>Hours</span>
                <input type="number" min={1} max={2160} value={hours} onInput={(e) => setHours((e.target as HTMLInputElement).value)} />
              </label>
            )}
            {error && <p class="f-error">{error}</p>}
            <button class="f-btn f-btn--primary" disabled={!recipient.trim()}>
              <Icon name="shield" size={18} /> Create verified link
            </button>
          </form>
        )}
        {links.length > 0 && (
          <>
            <h3 class="f-step-title">Links you've made</h3>
            {links.map((l) => (
              <div class="f-req" key={l.id}>
                <div class="f-req__text">
                  <strong>{l.recipient}</strong>
                  <small>
                    {l.revoked ? 'Revoked' : l.firstUsedAt ? `Opened ${prettyDate(l.firstUsedAt.slice(0, 10))} · ${l.views} view${l.views === 1 ? '' : 's'}` : `Not opened yet · ${l.ttlLabel} after opening`}
                  </small>
                </div>
                {!l.revoked && (
                  <button
                    class="f-btn f-btn--small"
                    onClick={async () => {
                      await community.revokeLink(l.id).catch(() => {});
                      load();
                    }}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </Sheet>
  );
}
