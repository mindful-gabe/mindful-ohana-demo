// The kid app at /kids: sign in with a code from a grown-up (or username + PIN), chat with approved friends,
// share favorite moves. Every message is screened on the server; grown-ups can read every chat (and kids are told so).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, AVATAR_EMOJI, EVENT_KIND_EMOJI, kidsApi, type KidConversation, type KidEvent, type KidMe, type KidProfile, type KidTraining } from './api';
import { prettyDate } from './domain';
import { fmtTime } from './Board';
import { takeFragment } from './SignIn';
import { BeltProgress, Logo, Sheet } from './ui';
import { online } from './store';

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Oops, try again.');
const ava = (a: string | null) => AVATAR_EMOJI[a || ''] || '🐢';
type View = { name: 'home' } | { name: 'chat'; id: string } | { name: 'friend'; linkId: string } | { name: 'moves' };

export function KidsApp() {
  // Mindful Ohana D1: the kids' side has its own title.
  if (typeof document !== 'undefined') document.title = 'Mindful Ohana Kids';
  const [me, setMe] = useState<KidMe | null>(null);
  const [state, setState] = useState<'loading' | 'out' | 'in'>('loading');
  const [view, setView] = useState<View>({ name: 'home' });
  const [toast, setToast] = useState<string | null>(null);
  const say = (t: string) => (setToast(t), setTimeout(() => setToast(null), 3200));
  const load = () =>
    kidsApi
      .me()
      .then((m) => (setMe(m), setState('in')))
      .catch(() => setState('out'));
  useEffect(() => {
    // One-tap email link (#ml=…), only for an email a grown-up turned on. Otherwise check the session.
    const fromHash = () => {
      const ml = takeFragment('ml');
      if (ml) kidsApi.emailLink(ml).then(load).catch((e) => (say(msg(e)), load()));
      return !!ml;
    };
    if (!fromHash()) load();
    addEventListener('hashchange', fromHash);
    return () => removeEventListener('hashchange', fromHash);
  }, []);
  if (state === 'loading') return <div class="f-splash"><Logo size={64} /></div>;
  if (state === 'out' || !me) return <KidSignIn onIn={load} />;
  return (
    <div class="k-app">
      {!online.value && <p class="k-offline" role="status">📡 No internet right now. Chats and messages will wait until you're back online.</p>}
      {view.name === 'home' && <KidHome me={me} go={setView} reload={load} say={say} />}
      {view.name === 'chat' && <KidChat id={view.id} back={() => (setView({ name: 'home' }), load())} say={say} openFriend={(linkId) => setView({ name: 'friend', linkId })} />}
      {view.name === 'friend' && <FriendCard linkId={view.linkId} back={() => setView({ name: 'home' })} />}
      {view.name === 'moves' && <MyMoves me={me} back={() => (setView({ name: 'home' }), load())} say={say} />}
      {toast && <div class="f-toast" role="status">{toast}</div>}
    </div>
  );
}

function KidSignIn({ onIn }: { onIn: () => void }) {
  const [mode, setMode] = useState<'code' | 'pin' | 'email' | 'emailcode'>('code');
  const [email, setEmail] = useState('');
  const [emailOn, setEmailOn] = useState(false);
  const [sentTo, setSentTo] = useState('');
  useEffect(() => {
    api.config().then((c) => setEmailOn(!!c.auth.email)).catch(() => {});
  }, []);
  const [code, setCode] = useState('');
  const [u, setU] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div class="k-signin">
      <div class="k-signin__hero">
        <div class="k-bubbles" aria-hidden="true">🐢 🦈 🐙</div>
        <h1>Aloha, ninja!</h1>
        <p>Mindful Families · kids' chat</p>
      </div>
      <form
        class="k-card f-flow"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            setError(null);
            if (mode === 'email') {
              setSentTo((await kidsApi.emailStart(email)).sentTo);
              setCode('');
              setMode('emailcode');
              return;
            }
            if (mode === 'code') await kidsApi.device(code);
            else if (mode === 'emailcode') await kidsApi.emailVerify(email, code);
            else await kidsApi.pin(u, pin);
            onIn();
          } catch (err) {
            setError(msg(err));
          }
        }}
      >
        {mode === 'email' ? (
          <>
            <label class="f-field"><span>Your email</span><input key="kid-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellcheck={false} value={email} placeholder="you@example.com" onInput={(e) => setEmail((e.target as HTMLInputElement).value)} /></label>
            <p class="k-fine">Only works if your grown-up turned on email sign-in for you.</p>
            <button class="f-btn f-btn--primary k-btn" disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())}>Email me a code</button>
            <button type="button" class="f-link" onClick={() => setMode('code')}>I have a code from my grown-up</button>
          </>
        ) : mode === 'emailcode' ? (
          <>
            <p class="k-fine">We sent a code to {sentTo}, if your grown-up turned on email sign-in. You can also tap the link in the email.</p>
            <label class="f-field"><span>6-digit code from your email</span><input key="kid-email-code" class="k-codein" inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={6} value={code} onInput={(e) => setCode((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))} /></label>
            <button class="f-btn f-btn--primary k-btn" disabled={code.length !== 6}>Let's go!</button>
            <button type="button" class="f-link" onClick={() => setMode('email')}>Use a different email</button>
          </>
        ) : mode === 'code' ? (
          <>
            <label class="f-field">
              <span>Type the code your grown-up gave you</span>
              <input class="k-codein" value={code} maxLength={9} autoCapitalize="characters" placeholder="ABCD-1234" onInput={(e) => setCode((e.target as HTMLInputElement).value.toUpperCase())} />
            </label>
            <button class="f-btn f-btn--primary k-btn" disabled={code.replace(/[^A-Z0-9]/g, '').length < 8}>Let's go!</button>
            <button type="button" class="f-link" onClick={() => setMode('pin')}>Use my name and PIN</button>
            {emailOn && <button type="button" class="f-link" onClick={() => setMode('email')}>Sign in with my email</button>}
          </>
        ) : (
          <>
            <label class="f-field"><span>Username</span><input value={u} autoCapitalize="none" onInput={(e) => setU((e.target as HTMLInputElement).value.toLowerCase())} /></label>
            <label class="f-field"><span>PIN</span><input class="k-codein" type="password" inputMode="numeric" maxLength={6} value={pin} onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, ''))} /></label>
            <button class="f-btn f-btn--primary k-btn" disabled={!u || pin.length !== 6}>Let's go!</button>
            <button type="button" class="f-link" onClick={() => setMode('code')}>I have a code</button>
          </>
        )}
        {error && <p class="f-error">{error}</p>}
      </form>
      <p class="k-fine">Only MiMA kids with a grown-up's OK can sign in. Never share your PIN.</p>
    </div>
  );
}

function KidHome({ me, go, reload, say }: { me: KidMe; go: (v: View) => void; reload: () => void; say: (t: string) => void }) {
  const [add, setAdd] = useState(false);
  const [group, setGroup] = useState(false);
  const first = me.me.name.split(' ')[0];
  return (
    <div class="k-page">
      <header class="k-head">
        <span class="k-ava k-ava--lg">{ava(me.me.avatar)}</span>
        <div>
          <p>Aloha,</p>
          <h1>{first}!</h1>
        </div>
        <button class="k-iconbtn" aria-label="Sign out" onClick={async () => (await kidsApi.signout().catch(() => {}), location.reload())}>⏻</button>
      </header>
      <p class="k-notice">👀 {me.notice} Be kind, be mindful.</p>
      <MyTraining />
      {(me.pending.some((p) => p.needsMyYes) || me.groups.some((g) => g.needsMyYes)) && (
        <section class="k-card">
          <h2>New!</h2>
          {me.pending.filter((p) => p.needsMyYes).map((p) => (
            <div class="k-req" key={p.linkId}>
              <span class="k-ava">{ava(p.avatar)}</span>
              <p><strong>{p.name}</strong> wants to be chat friends</p>
              <button class="f-btn f-btn--primary f-btn--small" onClick={async () => (await kidsApi.answerFriend(p.linkId, 'accept'), say('Yay! Your grown-ups will OK it too.'), reload())}>Yes!</button>
              <button class="f-btn f-btn--soft f-btn--small" onClick={async () => (await kidsApi.answerFriend(p.linkId, 'decline'), reload())}>No thanks</button>
            </div>
          ))}
          {me.groups.filter((g) => g.needsMyYes).map((g) => (
            <div class="k-req" key={g.id}>
              <span class="k-ava">👥</span>
              <p>Join <strong>{g.name}</strong>?</p>
              <button class="f-btn f-btn--primary f-btn--small" onClick={async () => (await kidsApi.group(g.id, 'accept'), reload())}>Join</button>
              <button class="f-btn f-btn--soft f-btn--small" onClick={async () => (await kidsApi.group(g.id, 'decline'), reload())}>No thanks</button>
            </div>
          ))}
        </section>
      )}
      <section>
        <div class="k-sec"><h2>Friends</h2><button class="k-add" onClick={() => setAdd(true)}>＋ Add</button></div>
        <div class="k-friends">
          {me.friends.map((f) => (
            <button class="k-friend" key={f.id} onClick={() => go({ name: 'friend', linkId: f.linkId })}>
              <span class="k-ava k-ava--md">{ava(f.avatar)}</span>
              <span>{f.name.split(' ')[0]}</span>
            </button>
          ))}
          {me.pending.filter((p) => !p.needsMyYes).map((p) => (
            <div class="k-friend k-friend--wait" key={p.linkId}>
              <span class="k-ava k-ava--md">{ava(p.avatar)}</span>
              <span>{p.name.split(' ')[0]}</span>
              <small>⏳ {p.waitingFor.join(' + ')}</small>
            </div>
          ))}
          {me.friends.length === 0 && me.pending.length === 0 && <p class="k-empty">Ask a friend at class for their friend code!</p>}
        </div>
      </section>
      <section>
        <div class="k-sec"><h2>Chats</h2>{me.friends.length > 0 && <button class="k-add" onClick={() => setGroup(true)}>＋ Group</button>}</div>
        {me.chats.map((c) => (
          <button class="k-chatrow" key={c.id} onClick={() => go({ name: 'chat', id: c.id })}>
            <span class="k-ava k-ava--md">{c.kind === 'group' ? '👥' : ava(c.avatar)}</span>
            <span class="k-chatrow__text">
              <strong>{c.title}</strong>
              <small>{c.last ? `${c.last.mine ? 'You: ' : ''}${c.last.text ?? 'Message removed'}` : 'Say aloha 👋'}</small>
            </span>
          </button>
        ))}
        {me.chats.length === 0 && <p class="k-empty">When a friend is approved, your chat shows up here.</p>}
      </section>
      <KidMyEvents />
      <button class="k-movesbtn" onClick={() => go({ name: 'moves' })}>
        <span>🥋 My favorite moves</span>
        <small>{me.me.favoriteMoves.length ? me.me.favoriteMoves.join(' · ') : 'Pick yours!'}</small>
      </button>
      <p class="k-fine">My friend code: <strong class="f-mono">{me.me.friendCode}</strong> — share it in person only.</p>
      {add && <AddFriend code={me.me.friendCode} onClose={() => (setAdd(false), reload())} say={say} />}
      {group && <NewGroup friends={me.friends} onClose={() => (setGroup(false), reload())} say={say} />}
    </div>
  );
}

/** Phase 8: the kid's own training. Hidden when the flag is off (the route answers 404). */
function MyTraining() {
  const [t, setT] = useState<KidTraining | null>(null);
  useEffect(() => {
    kidsApi.training().then(setT).catch(() => setT(null));
  }, []);
  if (!t) return null;
  const sinceYear = t.since ? t.since.slice(0, 4) : null;
  return (
    <section class="k-card k-train" aria-labelledby="k-train-h">
      <h2 id="k-train-h">🥋 My training {sinceYear && <small>· training since {sinceYear}</small>}</h2>
      <BeltProgress rank={t.rank} />
      <div class="k-train__stats">
        {t.streak != null && (
          <div>
            <strong>{t.streak} 🔥</strong>
            <span>in a row</span>
          </div>
        )}
        {t.thisMonth != null && (
          <div>
            <strong>{t.thisMonth}</strong>
            <span>this month</span>
          </div>
        )}
        <div>
          <strong>{t.last60}</strong>
          <span>in 2 months</span>
        </div>
        {t.assistingCredits ? (
          <div>
            <strong>{t.assistingCredits} 🤝</strong>
            <span>{t.assistingCredits === 1 ? 'assisting hour' : 'assisting hours'} since Apr 2026</span>
          </div>
        ) : null}
      </div>
      {t.recent.length > 0 && (
        <div class="k-train__dots" role="img" aria-label={`My last ${t.recent.length} classes: ${t.recent.filter((r) => r.present).length} on the mat`}>
          {t.recent.map((r) => (
            <span key={r.date} class={`k-dot ${r.present ? 'is-in' : ''}`} title={`${prettyDate(r.date)}${r.present ? ': on the mat' : ''}`} />
          ))}
        </div>
      )}
      <p class="k-cheer">{t.cheer}</p>
      <h3 class="k-train__h3">Next classes</h3>
      {t.next.length === 0 ? (
        <p class="k-empty">{t.onBreak ? 'On a break for now.' : 'No class on the calendar. Ask your grown-up!'}</p>
      ) : (
        <ul class="k-next">
          {t.next.map((n) => (
            <li key={n.date + n.time}>
              <strong>{n.today ? 'Today' : prettyDate(n.date)}</strong>
              <span>
                {n.time ?? ''} {n.title}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AddFriend({ code, onClose, say }: { code: string; onClose: () => void; say: (t: string) => void }) {
  const [v, setV] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="Add a friend" onClose={onClose}>
      <form class="f-flow" onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await kidsApi.addFriend(v);
          say(r.status === 'active' ? 'You are already friends!' : `Asked ${r.name ?? 'your friend'}! Grown-ups on both sides OK it first.`);
          onClose();
        } catch (err) {
          setError(msg(err));
        }
      }}>
        <label class="f-field"><span>Your friend's code</span><input class="k-codein" value={v} placeholder="MM-ABCDE" maxLength={8} autoCapitalize="characters" onInput={(e) => setV((e.target as HTMLInputElement).value.toUpperCase())} /></label>
        <button class="f-btn f-btn--primary k-btn" disabled={v.replace(/[^A-Z0-9]/g, '').length < 7}>Send friend request</button>
        <p class="f-fine">Your code is <strong class="f-mono">{code}</strong>. Only swap codes with kids you know from class.</p>
        {error && <p class="f-error">{error}</p>}
      </form>
    </Sheet>
  );
}

function NewGroup({ friends, onClose, say }: { friends: KidMe['friends']; onClose: () => void; say: (t: string) => void }) {
  const [name, setName] = useState('');
  const [pick, setPick] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="New group chat" onClose={onClose}>
      <form class="f-flow" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await kidsApi.newGroup(name, pick);
          say('Group made! It opens when everyone’s grown-ups say OK.');
          onClose();
        } catch (err) {
          setError(msg(err));
        }
      }}>
        <label class="f-field"><span>Group name</span><input value={name} maxLength={40} placeholder="Samurai Squad crew" onInput={(e) => setName((e.target as HTMLInputElement).value)} /></label>
        <div class="k-pick">
          {friends.map((f) => (
            <button type="button" key={f.id} class={`k-pickitem ${pick.includes(f.id) ? 'is-on' : ''}`} onClick={() => setPick(pick.includes(f.id) ? pick.filter((x) => x !== f.id) : [...pick, f.id])}>
              <span class="k-ava">{ava(f.avatar)}</span> {f.name}
            </button>
          ))}
        </div>
        {error && <p class="f-error">{error}</p>}
        <button class="f-btn f-btn--primary k-btn" disabled={!name.trim() || !pick.length}>Make group</button>
      </form>
    </Sheet>
  );
}

function KidChat({ id, back, say, openFriend }: { id: string; back: () => void; say: (t: string) => void; openFriend: (linkId: string) => void }) {
  const [c, setC] = useState<KidConversation | null>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = () => kidsApi.conversation(id).then(setC).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, [id]);
  useEffect(() => end.current?.scrollIntoView?.({ block: 'end' }), [c?.messages.length]);
  if (!c) return <div class="k-page" />;
  return (
    <div class="k-chat">
      <header class="k-chat__head">
        <button class="k-iconbtn" aria-label="Back" onClick={back}>‹</button>
        <strong onClick={() => c.linkId && openFriend(c.linkId)}>{c.kind === 'group' ? '👥 ' : ''}{c.title}</strong>
        <button class="k-iconbtn" aria-label="More" onClick={() => setMenu(true)}>⋯</button>
      </header>
      <p class="k-notice k-notice--slim">👀 {c.notice}</p>
      <div class="k-thread" role="log" aria-live="polite" aria-label="Messages">
        {c.messages.map((m) => (
          <div class={`k-msg ${m.mine ? 'k-msg--mine' : ''} ${m.state !== 'delivered' ? 'k-msg--' + m.state : ''} ${m.moves && m.state !== 'removed' ? 'k-msg--card' : ''}`} key={m.id}>
            {!m.mine && c.kind === 'group' && <small>{m.fromName}</small>}
            {m.moves && m.state !== 'removed' ? (
              <div class="k-movecard">
                <span>⭐ {m.mine ? 'My' : `${m.fromName.split(' ')[0]}'s`} favorite moves</span>
                <ul>{m.moves.map((mv) => <li key={mv}>{mv}</li>)}</ul>
              </div>
            ) : (
              <p>{m.state === 'removed' ? 'A coach removed this message.' : m.text}</p>
            )}
            {m.state === 'held' && <em>Not sent: grown-ups share phone numbers & addresses, not kids.</em>}
            {!m.mine && m.state === 'delivered' && <button class="k-flag" aria-label={`Report this message from ${m.fromName}`} onClick={() => setReport(m.id)}>⚑</button>}
          </div>
        ))}
        <div ref={end} />
      </div>
      {note && <p class="k-filter">{note}</p>}
      {c.canSend ? (
        <form class="k-compose" onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          try {
            const r = await kidsApi.send(id, text);
            setNote(r.note);
            setText('');
            load();
          } catch (err) {
            say(msg(err));
          }
        }}>
          <input value={text} maxLength={500} aria-label="Message" placeholder="Say something kind…" onInput={(e) => setText((e.target as HTMLInputElement).value)} />
          <div class="k-quick" role="group" aria-label="Quick replies">
            <button type="button" class="k-quick__moves" onClick={async () => {
              try {
                await kidsApi.movesCard(id);
                load();
              } catch (err) {
                say(msg(err));
              }
            }}>⭐ Share my moves</button>
            {['Oss! 🥋', 'See you at class!', 'Nice armbar!', '🤙'].map((q) => <button type="button" key={q} onClick={() => setText(q)}>{q}</button>)}
          </div>
          <button class="k-send" aria-label="Send">➤</button>
        </form>
      ) : (
        <p class="k-closed">This chat is closed.</p>
      )}
      {report && (
        <Sheet title="Tell a coach" onClose={() => setReport(null)}>
          <div class="f-flow">
            <p class="f-muted">What's wrong with this message? A coach will look, and your grown-up can see it too.</p>
            {[['mean', '😠 It was mean'], ['scary', '😟 It scared me'], ['private_info', '🔒 It shares private stuff'], ['other', '🤔 Something else']].map(([k, l]) => (
              <button key={k} class="f-btn f-btn--soft" onClick={async () => {
                const r = await kidsApi.report(report, k).catch(() => null);
                setReport(null);
                if (r) say(r.note);
              }}>{l}</button>
            ))}
          </div>
        </Sheet>
      )}
      {menu && (
        <Sheet title={c.title} onClose={() => setMenu(false)}>
          <div class="f-flow">
            {c.kind === 'dm' && c.linkId && (
              <>
                <button class="f-btn f-btn--soft" onClick={() => (setMenu(false), openFriend(c.linkId!))}>🥋 See their moves</button>
                <button class="f-btn f-btn--danger" onClick={async () => {
                  await kidsApi.answerFriend(c.linkId!, 'block').catch(() => {});
                  setMenu(false);
                  say('Blocked. They can’t message you. Tell a grown-up if something felt wrong.');
                  load();
                }}>🚫 Block</button>
              </>
            )}
            {c.kind === 'group' && (
              <button class="f-btn f-btn--danger" onClick={async () => (await kidsApi.group(id, 'leave').catch(() => {}), back())}>👋 Leave group</button>
            )}
            <p class="f-fine">Feeling unsure? Talk to your grown-up or a coach anytime.</p>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function FriendCard({ linkId, back }: { linkId: string; back: () => void }) {
  const [f, setF] = useState<KidProfile | null>(null);
  useEffect(() => {
    kidsApi.friend(linkId).then((r) => setF(r.friend)).catch(() => back());
  }, [linkId]);
  if (!f) return <div class="k-page" />;
  return (
    <div class="k-page">
      <button class="k-iconbtn" aria-label="Back" onClick={back}>‹</button>
      <div class="k-profile">
        <span class="k-ava k-ava--xl">{ava(f.avatar)}</span>
        <h1>{f.name}</h1>
        {f.rank && <p>{f.rank}</p>}
      </div>
      <section class="k-card">
        <h2>⭐ Favorite moves</h2>
        <div class="k-chips">{f.favoriteMoves.length ? f.favoriteMoves.map((m) => <span class="k-chip" key={m}>{m}</span>) : <p class="k-empty">None picked yet</p>}</div>
      </section>
      <section class="k-card">
        <h2>🥋 Technique list</h2>
        {f.techniques.length ? (
          <ul class="k-tech">
            {f.techniques.map((t) => <li key={t.move}><span>{t.move}</span><b class={t.status === 'got_it' ? 'is-got' : ''}>{t.status === 'got_it' ? 'Got it! ✅' : 'Learning 🌱'}</b></li>)}
          </ul>
        ) : <p class="k-empty">Nothing yet</p>}
      </section>
    </div>
  );
}

function MyMoves({ me, back, say }: { me: KidMe; back: () => void; say: (t: string) => void }) {
  const [fav, setFav] = useState<string[]>(me.me.favoriteMoves);
  const [tech, setTech] = useState<Record<string, 'learning' | 'got_it'>>(Object.fromEntries(me.me.techniques.map((t) => [t.move, t.status])));
  const [avatar, setAvatar] = useState(me.me.avatar || 'turtle');
  const cycle = (m: string) => {
    const cur = tech[m];
    const next = { ...tech };
    if (!cur) next[m] = 'learning';
    else if (cur === 'learning') next[m] = 'got_it';
    else delete next[m];
    setTech(next);
  };
  return (
    <div class="k-page">
      <header class="k-chat__head k-chat__head--plain">
        <button class="k-iconbtn" aria-label="Back" onClick={back}>‹</button>
        <strong>My moves</strong>
        <button class="k-save" onClick={async () => {
          await kidsApi.moves(fav, Object.entries(tech).map(([move, status]) => ({ move, status })), avatar).catch((e) => say(msg(e)));
          say('Saved! Your friends can see these.');
          back();
        }}>Save</button>
      </header>
      <section class="k-card">
        <h2>⭐ My top 5 <small>{fav.length}/5</small></h2>
        {fav.length ? <ol class="k-top">{fav.map((m) => <li key={m}>{m}</li>)}</ol> : <p class="k-fine">Tap ☆ next to a move you've learned to make it a favorite. Friends see your top 5.</p>}
        <p class="k-fine">Tap a move once = learning 🌱, twice = got it ✅, three times = clear. Moves from the next belt can be “learning”.</p>
      </section>
      <section class="k-card">
        <h2>My animal</h2>
        <div class="k-avapick">
          {me.avatars.map((a) => <button key={a} class={`k-ava ${avatar === a ? 'is-on' : ''}`} onClick={() => setAvatar(a)} aria-label={a} aria-pressed={avatar === a}>{AVATAR_EMOJI[a]}</button>)}
        </div>
      </section>
      {(me.curriculum || [{ level: 'all', label: 'Studio moves', moves: me.moveCatalog, state: 'mine' as const }]).map((lv) => (
        <section class={`k-card k-level k-level--${lv.state}`} key={lv.level} aria-label={`${lv.label}${lv.state === 'mine' ? ', my belt' : lv.state === 'next' ? ', coming up next' : lv.state === 'later' ? ', later belts' : ''}`}>
          <h2>
            {lv.state === 'mine' ? '🥋 ' : lv.state === 'done' ? '✅ ' : lv.state === 'next' ? '🌱 ' : '🔒 '}
            {lv.label}
            <small>{lv.state === 'mine' ? 'my belt' : lv.state === 'next' ? 'coming up next' : lv.state === 'later' ? 'later' : 'learned'}</small>
          </h2>
          {lv.state === 'later' ? (
            <p class="k-fine">{lv.moves.length} moves you'll learn at higher belts. Keep training! 💪</p>
          ) : (
            <div class="k-chips">
              {lv.moves.map((m) => {
                const canFav = lv.state === 'mine' || lv.state === 'done';
                return (
                  <span class="k-move" key={m}>
                    <button class={`k-chip ${tech[m] === 'got_it' ? 'is-got' : tech[m] ? 'is-learn' : ''}`} aria-label={`${m}: ${tech[m] === 'got_it' ? 'got it' : tech[m] ? 'learning' : 'not started'}. Tap to change.`} onClick={() => (canFav ? cycle(m) : setTech(tech[m] ? Object.fromEntries(Object.entries(tech).filter(([k]) => k !== m)) : { ...tech, [m]: 'learning' }))}>
                      {tech[m] === 'got_it' ? '✅ ' : tech[m] ? '🌱 ' : ''}{m}
                    </button>
                    {canFav && (
                      <button class={`k-star ${fav.includes(m) ? 'is-on' : ''}`} aria-pressed={fav.includes(m)} aria-label={`Favorite: ${m}`} disabled={!fav.includes(m) && fav.length >= 5} onClick={() => setFav(fav.includes(m) ? fav.filter((x) => x !== m) : [...fav, m])}>{fav.includes(m) ? '★' : '☆'}</button>
                    )}
                  </span>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function KidMyEvents() {
  const [events, setEvents] = useState<KidEvent[] | null>(null);
  useEffect(() => {
    kidsApi.myEvents().then((r) => setEvents(r.events)).catch(() => setEvents(null)); // 404 while studio events are off
  }, []);
  if (!events) return null;
  return (
    <section>
      <div class="k-sec"><h2>My events</h2></div>
      {events.length === 0 && <p class="k-empty">When your grown-up says yes to a studio event, it shows up here.</p>}
      {events.map((e) => (
        <div class="k-myevent" key={e.id}>
          <span class="k-ava k-ava--md" aria-hidden="true">{EVENT_KIND_EMOJI[e.kind] || '📣'}</span>
          <span class="k-chatrow__text">
            <strong>{e.title}</strong>
            <small>{prettyDate(e.date)} · {fmtTime(e.time)} · {e.place}{e.myStatus === 'maybe' ? ' · maybe' : e.myStatus === 'waitlist' ? ' · waitlist' : ''}</small>
          </span>
        </div>
      ))}
    </section>
  );
}
