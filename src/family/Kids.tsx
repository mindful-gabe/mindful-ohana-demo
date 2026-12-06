// Guardian side of Phase 2 "Mindful Families": consent, kid accounts, approvals, reading every chat, events board.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, AVATAR_EMOJI, kidsGuardian, type FamilyEvent, type GuardianConversation, type KidApproval, type KidChildRow } from './api';
import { prettyDate } from './domain';
import { Toggle } from './Flows';
import { Icon } from './icons';
import { config, screen, showToast } from './store';
import { Chip, Sheet } from './ui';

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Please try again.');
const hst = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' });
const FLAG_LABEL: Record<string, string> = { contact_phone: 'phone number', contact_email: 'email', contact_address: 'address', contact_link: 'link', contact_social: 'app/handle', profanity: 'language', unkind: 'unkind', severe: 'needs a check-in' };

function Back({ to = 'tab' as 'tab' | 'kids', label = 'Family' }) {
  return (
    <button class="f-back" onClick={() => (screen.value = { name: to } as never)}>
      <Icon name="back" /> {label}
    </button>
  );
}

export function KidsScreen() {
  const [data, setData] = useState<Awaited<ReturnType<typeof kidsGuardian.overview>> | null>(null);
  const [sheet, setSheet] = useState<{ kind: 'consent' | 'create' | 'device' | 'settings'; row: KidChildRow } | null>(null);
  const load = () => kidsGuardian.overview().then(setData).catch((e) => showToast(msg(e)));
  useEffect(() => {
    load();
  }, []);
  async function answer(a: KidApproval, yes: boolean) {
    try {
      if (a.kind === 'friend') await kidsGuardian.link(a.id, yes ? 'approve' : 'decline');
      else await kidsGuardian.group(a.id, a.kidId, yes ? 'approve' : 'decline');
      showToast(yes ? 'Approved. Mahalo!' : 'Declined. We let them know kindly.');
      load();
    } catch (e) {
      showToast(msg(e));
    }
  }
  if (!data) return <div class="f-page"><Back /><p class="f-muted">Loading…</p></div>;
  return (
    <div class="f-page">
      <Back />
      <header class="f-title">
        <h1>Mindful Families</h1>
        <p class="f-muted">A kids-only space to chat with approved mat friends and share favorite moves. You approve every friend, and you can read every chat.</p>
      </header>
      {data.approvals.length > 0 && (
        <section class="f-card f-card--hi">
          <h2>Needs your OK</h2>
          {data.approvals.map((a) => (
            <div class="f-approval" key={a.id + a.kidId}>
              <p>
                {a.kind === 'friend' ? (
                  <>
                    <strong>{a.kidName}</strong> and <strong>{a.otherName}</strong>
                    {a.otherRank ? <small> ({a.otherRank})</small> : null} want to be chat friends.{' '}
                    <span class="f-muted">Their grown-up approves too.</span>
                  </>
                ) : (
                  <>
                    <strong>{a.kidName}</strong> was invited to the group <strong>“{a.groupName}”</strong> with {a.members?.join(', ')}.
                  </>
                )}
              </p>
              <div class="f-row-btns">
                <button class="f-btn f-btn--primary f-btn--small" onClick={() => answer(a, true)}>Approve</button>
                <button class="f-btn f-btn--soft f-btn--small" onClick={() => answer(a, false)}>Not now</button>
              </div>
            </div>
          ))}
        </section>
      )}
      {data.children.map((c) => (
        <section class="f-card" key={c.studentId}>
          {c.account ? (
            <>
              <div class="f-share-head">
                <span class="k-ava k-ava--md">{AVATAR_EMOJI[c.account.avatar] || '🐢'}</span>
                <div>
                  <h2>{c.account.displayName}</h2>
                  <small class="f-muted">
                    {c.account.status === 'active' ? 'Active' : c.account.status === 'paused' ? 'Paused by you' : 'Paused by the studio'} · {c.stats?.friends ?? 0} friends · chats kept {c.account.retentionDays} days
                  </small>
                </div>
              </div>
              {(c.stats?.flagged ?? 0) > 0 && (
                <p class="f-flagline">
                  <Icon name="shield" size={16} /> {c.stats!.flagged} message{c.stats!.flagged === 1 ? ' was' : 's were'} caught by the safety filter. A coach reviews each one.
                </p>
              )}
              <div class="f-kv">
                <span>Friend code</span>
                <strong class="f-mono">{c.account.friendCode}</strong>
              </div>
              <p class="f-fine">Kids share this code in person at class. There is no search, so nobody can find {c.firstName} without it.</p>
              {c.account.favoriteMoves && (
                <div class="b-moves">
                  <span>⭐ {c.firstName}'s favorite moves (friends see these)</span>
                  {c.account.favoriteMoves.length ? <ul>{c.account.favoriteMoves.map((m) => <li key={m}>{m}</li>)}</ul> : <p class="f-fine">None picked yet.</p>}
                  {!!c.account.techniques?.length && <p class="f-fine">Technique list: {c.account.techniques.filter((t) => t.status === 'got_it').length} got it, {c.account.techniques.filter((t) => t.status === 'learning').length} learning.</p>}
                </div>
              )}
              <button class="f-row" onClick={() => (screen.value = { name: 'kidChats', id: c.account!.id })}>
                <span>Read {c.firstName}'s chats</span>
                <Icon name="chevron" />
              </button>
              <button class="f-row" onClick={() => setSheet({ kind: 'device', row: c })}>
                <span>Sign {c.firstName} in on a device</span>
                <Icon name="chevron" />
              </button>
              <button class="f-row" onClick={() => setSheet({ kind: 'settings', row: c })}>
                <span>Settings, pause or delete</span>
                <Icon name="chevron" />
              </button>
            </>
          ) : c.consent?.status === 'verified' ? (
            <>
              <h2>{c.firstName}: consent confirmed ✓</h2>
              <p class="f-muted">Confirmed by the studio {c.consent.verifiedAt ? prettyDate(c.consent.verifiedAt.slice(0, 10)) : ''}. Create {c.firstName}'s sign-in.</p>
              <button class="f-btn f-btn--primary" onClick={() => setSheet({ kind: 'create', row: c })}>Create {c.firstName}'s account</button>
            </>
          ) : c.consent?.status === 'pending' ? (
            <>
              <h2>{c.firstName}: almost there</h2>
              <p class="f-muted">Show this code to a coach or Renee at the front desk. They'll check it's you and confirm.</p>
              <div class="f-bigcode">{c.consent.ref}</div>
              <button class="f-link f-link--quiet" onClick={async () => (await kidsGuardian.withdraw(c.consent!.id).catch(() => {}), load())}>Cancel this request</button>
            </>
          ) : (
            <>
              <h2>{c.firstName}</h2>
              <p class="f-muted">No kid account. That's the default.</p>
              <button class="f-btn f-btn--soft" onClick={() => setSheet({ kind: 'consent', row: c })}>Set up a kid account</button>
            </>
          )}
        </section>
      ))}
      <button class="f-row f-card" onClick={() => (screen.value = { name: 'events' })}>
        <span>🏖️ Island families events: beach days, BBQs, playdates</span>
        <Icon name="chevron" />
      </button>
      {sheet?.kind === 'consent' && <ConsentSheet row={sheet.row} version={data.consentVersion} onClose={() => (setSheet(null), load())} />}
      {sheet?.kind === 'create' && <CreateSheet row={sheet.row} avatars={data.avatars} onClose={() => (setSheet(null), load())} />}
      {sheet?.kind === 'device' && <DeviceSheet row={sheet.row} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'settings' && <SettingsSheet row={sheet.row} choices={data.retentionChoices} onClose={() => (setSheet(null), load())} />}
    </div>
  );
}

function ConsentSheet({ row, version, onClose }: { row: KidChildRow; version: string; onClose: () => void }) {
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={`A kid account for ${row.firstName}`} onClose={onClose}>
      <div class="f-flow">
        <p class="f-muted">Before {row.firstName} can have an account, we need your permission, confirmed in person.</p>
        <ul class="f-ticks">
          <li>{row.firstName} can chat only with mat friends that you AND their grown-up approve.</li>
          <li>You can read every chat {row.firstName} is in. So can the grown-ups of the other kids in that chat.</li>
          <li>No adults can message {row.firstName}. No public profile, no search, no photos.</li>
          <li>Phone numbers, addresses, links and app names are blocked, and a coach reviews anything flagged.</li>
          <li>We keep: first name + last initial, belt, favorite moves, and chats (90 days by default; you choose).</li>
          <li>You can pause, delete, or withdraw permission any time. Deleting removes {row.firstName}'s messages.</li>
        </ul>
        <Toggle label={`I'm ${row.firstName}'s parent or legal guardian and I agree`} hint={`Terms version ${version}`} on={agree} onChange={setAgree} />
        {error && <p class="f-error">{error}</p>}
        <button
          class="f-btn f-btn--primary"
          disabled={!agree}
          onClick={async () => {
            try {
              await kidsGuardian.consent(row.studentId, version);
              onClose();
            } catch (e) {
              setError(msg(e));
            }
          }}
        >
          Continue: confirm at the front desk
        </button>
        <p class="f-fine">Why in person? It's the surest way to know a real parent said yes (COPPA-style verifiable consent).</p>
      </div>
    </Sheet>
  );
}

function CreateSheet({ row, avatars, onClose }: { row: KidChildRow; avatars: string[]; onClose: () => void }) {
  const [username, setU] = useState('');
  const [pin, setPin] = useState('');
  const [avatar, setA] = useState(avatars[0]);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={`${row.firstName}'s sign-in`} onClose={onClose}>
      <form
        class="f-flow"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await kidsGuardian.create(row.studentId, username, pin, avatar);
            showToast(`${row.firstName}'s account is ready!`);
            onClose();
          } catch (err) {
            setError(msg(err));
          }
        }}
      >
        <h3 class="f-step-title">Pick an animal</h3>
        <div class="k-avapick">
          {avatars.map((a) => (
            <button type="button" key={a} class={`k-ava ${avatar === a ? 'is-on' : ''}`} onClick={() => setA(a)} aria-label={a} aria-pressed={avatar === a}>
              {AVATAR_EMOJI[a]}
            </button>
          ))}
        </div>
        <label class="f-field">
          <span>Username (only for signing in; friends never see it)</span>
          <input value={username} autoCapitalize="none" maxLength={20} onInput={(e) => setU((e.target as HTMLInputElement).value.toLowerCase())} placeholder="e.g. miasurf" />
        </label>
        <label class="f-field">
          <span>6-digit PIN</span>
          <input inputMode="numeric" type="password" maxLength={6} value={pin} onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, ''))} />
        </label>
        <p class="f-fine">Friends see only {row.firstName}'s first name and last initial, the animal, belt and favorite moves.</p>
        {error && <p class="f-error">{error}</p>}
        <button class="f-btn f-btn--primary" disabled={username.length < 4 || pin.length !== 6}>Create account</button>
      </form>
    </Sheet>
  );
}

function DeviceSheet({ row, onClose }: { row: KidChildRow; onClose: () => void }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  useEffect(() => {
    kidsGuardian.deviceCode(row.account!.id).then(setCode).catch((e) => showToast(msg(e)));
  }, []);
  return (
    <Sheet title={`Sign ${row.firstName} in`} onClose={onClose}>
      <div class="f-flow">
        <p class="f-muted">On {row.firstName}'s tablet or phone, open <strong>{location.host}/kids</strong> and type this code. It works once, for 10 minutes.</p>
        {code && <div class="f-bigcode">{code.code}</div>}
        {code && <p class="f-fine">Expires {hst(code.expiresAt)} HST. {row.firstName} can also use their username and PIN.</p>}
      </div>
    </Sheet>
  );
}

function SettingsSheet({ row, choices, onClose }: { row: KidChildRow; choices: number[]; onClose: () => void }) {
  const a = row.account!;
  const [days, setDays] = useState(a.retentionDays);
  const [confirm, setConfirm] = useState(false);
  const save = async (patch: Record<string, unknown>, note: string) => {
    try {
      await kidsGuardian.update(a.id, patch);
      showToast(note);
      onClose();
    } catch (e) {
      showToast(msg(e));
    }
  };
  return (
    <Sheet title={`${row.firstName}'s settings`} onClose={onClose}>
      <div class="f-flow">
        {config.value?.auth.email && <KidEmailSettings row={row} />}
        <h3 class="f-step-title">Keep chats for</h3>
        <div class="f-chips">
          {choices.map((d) => (
            <Chip key={d} on={days === d} onClick={() => setDays(d)}>
              {d === 365 ? '1 year' : `${d} days`}
            </Chip>
          ))}
        </div>
        <p class="f-fine">In a chat with friends, the shortest setting of any kid in it wins. Older messages are deleted for everyone.</p>
        <button class="f-btn f-btn--soft" disabled={days === a.retentionDays} onClick={() => save({ retentionDays: days }, 'Saved.')}>Save</button>
        <button class="f-btn f-btn--soft" onClick={() => save({ newFriendCode: true }, 'New friend code made. Old one no longer works.')}>Make a new friend code</button>
        {a.status === 'active' ? (
          <button class="f-btn f-btn--soft" onClick={() => save({ status: 'paused' }, `${row.firstName}'s account is paused and signed out.`)}>Pause {row.firstName}'s account</button>
        ) : a.status === 'paused' ? (
          <button class="f-btn f-btn--soft" onClick={() => save({ status: 'active' }, 'Account turned back on.')}>Turn the account back on</button>
        ) : (
          <p class="f-muted">The studio paused this account. Please talk to the front desk.</p>
        )}
        {!confirm ? (
          <button class="f-link f-link--quiet" onClick={() => setConfirm(true)}>Delete {row.firstName}'s account…</button>
        ) : (
          <button class="f-btn f-btn--danger" onClick={async () => (await kidsGuardian.remove(a.id).catch(() => {}), showToast('Deleted. Messages and friend links removed.'), onClose())}>
            Yes, delete the account and {row.firstName}'s messages
          </button>
        )}
      </div>
    </Sheet>
  );
}

export function KidChatsScreen({ id }: { id: string }) {
  const [data, setData] = useState<{ kid: { displayName: string }; conversations: GuardianConversation[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => kidsGuardian.conversations(id).then((d) => (setData(d), setOpen((o) => o ?? d.conversations[0]?.id ?? null))).catch((e) => showToast(msg(e)));
  useEffect(() => {
    load();
  }, [id]);
  if (!data) return <div class="f-page"><Back to="kids" label="Mindful Families" /></div>;
  return (
    <div class="f-page">
      <Back to="kids" label="Mindful Families" />
      <header class="f-title">
        <h1>{data.kid.displayName.split(' ')[0]}'s chats</h1>
        <p class="f-muted">Everything {data.kid.displayName.split(' ')[0]} sends and receives, including messages our filter held back. Read-only: grown-ups can't post in kid chats.</p>
      </header>
      {data.conversations.length === 0 && <p class="f-muted">No chats yet.</p>}
      {data.conversations.map((c) => (
        <section class="f-card" key={c.id}>
          <button class="f-row f-row--flat" onClick={() => setOpen(open === c.id ? null : c.id)}>
            <span>
              <strong>{c.kind === 'group' ? `👥 ${c.title}` : c.title}</strong>
              <small class="f-muted"> · {c.messages.length} messages{c.status !== 'active' ? ` · ${c.status}` : ''}</small>
            </span>
            <Icon name="chevron" />
          </button>
          {open === c.id && (
            <div class="k-thread k-thread--read" role="log" aria-label={`Messages in ${c.title}`}>
              {c.messages.map((m) => (
                <div class={`k-msg ${m.from === id ? 'k-msg--mine' : ''} ${m.state !== 'delivered' ? 'k-msg--' + m.state : ''}`} key={m.id}>
                  <small>{m.fromName} · {hst(m.at)}</small>
                  <p>{m.text}</p>
                  {m.state === 'held' && <em>Held by the safety filter: not delivered</em>}
                  {m.state === 'removed' && <em>Removed by a coach</em>}
                  {m.flags.length > 0 && <em>Flagged: {m.flags.map((f) => FLAG_LABEL[f] || f).join(', ')}</em>}
                </div>
              ))}
              {c.kind === 'dm' && c.status === 'active' && (
                <button class="f-link f-link--quiet" onClick={async () => {
                  const l = await kidsGuardian.link(c.id, 'remove').catch(() => null);
                  if (l) (showToast('Friendship ended.'), load());
                }}>End this friendship</button>
              )}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

const KIND_EMOJI: Record<string, string> = { beach: '🏖️', bbq: '🍖', playdate: '🧸', party: '🎉', open_mat: '🥋', other: '🌺' };

export function EventsScreen() {
  const [events, setEvents] = useState<FamilyEvent[] | null>(null);
  const [posting, setPosting] = useState(false);
  const load = () => kidsGuardian.events().then((r) => setEvents(r.events)).catch((e) => showToast(msg(e)));
  useEffect(() => {
    load();
  }, []);
  return (
    <div class="f-page">
      <Back to="kids" label="Mindful Families" />
      <header class="f-title">
        <h1>Island families</h1>
        <p class="f-muted">Beach days, BBQs, playdates and parties from MiMA families. Members only; the studio checks each post first.</p>
      </header>
      <button class="f-btn f-btn--primary" onClick={() => setPosting(true)}>
        <Icon name="sparkle" size={18} /> Post an event
      </button>
      {events?.length === 0 && <p class="f-muted">Nothing planned yet. Start something!</p>}
      {events?.map((e) => (
        <section class="f-card k-event" key={e.id}>
          <div class="k-event__date">
            <span>{new Date(e.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</span>
            <strong>{e.date.slice(8)}</strong>
          </div>
          <div class="k-event__body">
            <h2>{KIND_EMOJI[e.kind] || '🌺'} {e.title}</h2>
            <p class="f-muted">{prettyDate(e.date)} · {fmtTime(e.time)} · {e.area}</p>
            <p>{e.details}</p>
            <small class="f-muted">{e.ages} · hosted by {e.hostName}{e.status === 'pending' ? ' · waiting for studio review' : ''}</small>
            {e.status === 'approved' && (
              <div class="k-rsvp">
                <span>{e.going} going</span>
                <div class="f-stepper">
                  <button aria-label="One fewer going" onClick={async () => (await kidsGuardian.rsvp(e.id, Math.max(0, e.myRsvp - 1)), load())}>−</button>
                  <strong>{e.myRsvp ? `We're ${e.myRsvp}` : 'RSVP'}</strong>
                  <button aria-label="One more going" onClick={async () => (await kidsGuardian.rsvp(e.id, e.myRsvp + 1), load())}>+</button>
                </div>
              </div>
            )}
          </div>
        </section>
      ))}
      {posting && <PostEventSheet onClose={() => (setPosting(false), load())} />}
    </div>
  );
}
const fmtTime = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

function PostEventSheet({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ kind: 'beach', title: '', date: '', time: '10:00', area: '', ages: 'All ages', details: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  return (
    <Sheet title="Post an event" onClose={onClose}>
      <form
        class="f-flow"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await kidsGuardian.postEvent(f);
            showToast('Sent to the studio. It shows up once a coach OKs it.');
            onClose();
          } catch (err) {
            setError(msg(err));
          }
        }}
      >
        <div class="f-chips">
          {Object.entries(KIND_EMOJI).map(([k, em]) => (
            <Chip key={k} on={f.kind === k} onClick={() => setF({ ...f, kind: k })}>
              {em} {k.replace('_', ' ')}
            </Chip>
          ))}
        </div>
        <label class="f-field"><span>What</span><input value={f.title} maxLength={80} onInput={set('title')} placeholder="Beach day + boogie boards" /></label>
        <div class="f-2col">
          <label class="f-field"><span>Date</span><input type="date" value={f.date} onInput={set('date')} /></label>
          <label class="f-field"><span>Time</span><input type="time" value={f.time} onInput={set('time')} /></label>
        </div>
        <label class="f-field"><span>Where (a park or beach, not a home address)</span><input value={f.area} maxLength={80} onInput={set('area')} placeholder="Kamaole Beach Park I" /></label>
        <label class="f-field"><span>Ages</span><input value={f.ages} maxLength={40} onInput={set('ages')} /></label>
        <label class="f-field"><span>Details</span><textarea rows={3} maxLength={600} value={f.details} onInput={set('details')} /></label>
        {error && <p class="f-error">{error}</p>}
        <button class="f-btn f-btn--primary" disabled={!f.title || !f.date || !f.area}>Send for review</button>
      </form>
    </Sheet>
  );
}

/** Guardian-controlled kid email sign-in: add the address, type the code from the kid's inbox, turn off any time. */
function KidEmailSettings({ row }: { row: KidChildRow }) {
  const a = row.account!;
  const [state, setState] = useState<{ email: { masked: string; on: boolean } | null; pending: string | null }>({ email: a.email || null, pending: a.emailPending || null });
  const [addr, setAddr] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="f-kidemail" aria-labelledby={`ke-${a.id}`}>
      <h3 class="f-step-title" id={`ke-${a.id}`}>Email sign-in</h3>
      <p class="f-fine">For keiki with an email but no phone. {row.firstName} can then sign in by email code. The same kid-safety rules apply, and you can still read every chat.</p>
      {state.email && !state.pending ? (
        <>
          <p class="f-kidemail__now"><Icon name="mail" size={18} /> {state.email.masked} · <strong>{state.email.on ? 'On' : 'Off'}</strong></p>
          <div class="f-row-actions">
            <button class="f-btn f-btn--soft f-btn--small" disabled={busy} onClick={() => run(async () => setState({ ...state, email: (await kidsGuardian.emailSetting(a.id, state.email!.on ? 'off' : 'on')).email }))}>{state.email.on ? 'Turn off' : 'Turn on'}</button>
            <button class="f-btn f-btn--soft f-btn--small" disabled={busy} onClick={() => run(async () => setState({ email: (await kidsGuardian.emailSetting(a.id, 'remove')).email, pending: null }))}>Remove email</button>
          </div>
        </>
      ) : state.pending ? (
        <form class="f-flow" onSubmit={(e) => (e.preventDefault(), run(async () => {
          const r = await kidsGuardian.confirmEmail(a.id, code);
          setState({ email: r.email, pending: null });
          showToast(`Email sign-in is on for ${row.firstName}.`);
        }))}>
          <p class="f-muted">We emailed a code to {state.pending}. Ask {row.firstName} to open that email and read you the code.</p>
          <label class="f-field"><span>Code from {row.firstName}'s email</span><input key="ke-code" class="f-code" inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={6} value={code} onInput={(e) => setCode((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))} /></label>
          <button class="f-btn f-btn--primary" disabled={busy || code.length !== 6}>Turn on email sign-in</button>
          <button type="button" class="f-link" onClick={() => setState({ ...state, pending: null })}>Use a different email</button>
        </form>
      ) : (
        <form class="f-flow" onSubmit={(e) => (e.preventDefault(), run(async () => {
          const r = await kidsGuardian.addEmail(a.id, addr);
          setCode('');
          setState({ ...state, pending: r.sentTo });
        }))}>
          <label class="f-field"><span>{row.firstName}'s email</span><input key="ke-addr" type="email" inputMode="email" autoCapitalize="none" spellcheck={false} value={addr} placeholder="name@example.com" onInput={(e) => setAddr((e.target as HTMLInputElement).value)} /></label>
          <button class="f-btn f-btn--soft" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr.trim())}>Send a confirmation code</button>
        </form>
      )}
      {error && <p class="f-error" role="alert">{error}</p>}
    </section>
  );
}
