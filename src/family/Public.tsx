// Public pages served by family.html: /community (vetted prospects: "Who trains here") and /v/<token> (verified record).
import { useEffect, useState } from 'preact/hooks';
import { ApiError, prospect, type BeltGuide, type RosterEntry, type VerifiedRecord } from './api';
import { prettyDate } from './domain';
import { Icon } from './icons';
import { BeltBar } from '../ui/BeltBar';
import { Logo, Sheet } from './ui';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' });
const noCopy = { onContextMenu: (e: Event) => e.preventDefault(), onDragStart: (e: Event) => e.preventDefault() };

export function ProspectApp() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem('mima-prospect'));
  const [data, setData] = useState<{ expiresAt: string; students: RosterEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [ask, setAsk] = useState<RosterEntry | null>(null);

  useEffect(() => {
    const grant = new URLSearchParams(location.search).get('grant');
    if (grant && !token) {
      prospect
        .redeem(grant)
        .then((r) => (sessionStorage.setItem('mima-prospect', r.token), setToken(r.token)))
        .catch((e) => setError(e instanceof ApiError ? e.message : 'This invite did not work.'));
      history.replaceState(null, '', '/community');
    }
  }, []);
  useEffect(() => {
    if (!token) return;
    prospect
      .roster(token)
      .then(setData)
      .catch((e) => {
        sessionStorage.removeItem('mima-prospect');
        setToken(null);
        setError(e instanceof ApiError ? e.message : 'Please confirm again.');
      });
  }, [token]);

  if (!token || !data)
    return (
      <div class="f-signin">
        <div class="f-signin__hero">
          <Logo size={56} />
          <div class="f-wordmark">Mindful Martial Arts</div>
          <div class="f-tagline">Who trains here</div>
        </div>
        <div class="f-signin__card">
          <h1>See who you might know</h1>
          <p class="f-muted">Families who said yes share a first name, a belt or a class, so you can see friendly faces before your first class. Confirm your phone to look for an hour.</p>
          {!sent ? (
            <form
              class="f-flow"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setSent((await prospect.otpStart(phone)).sentTo);
                  setError(null);
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : 'Please try again.');
                }
              }}
            >
              <label class="f-field">
                <span>Mobile number</span>
                <input type="tel" value={phone} placeholder="(808) 555-0123" onInput={(e) => setPhone((e.target as HTMLInputElement).value)} />
              </label>
              <button class="f-btn f-btn--primary" disabled={phone.replace(/\D/g, '').length < 10}>
                Text me a code
              </button>
            </form>
          ) : (
            <form
              class="f-flow"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const r = await prospect.otpVerify(phone, code);
                  sessionStorage.setItem('mima-prospect', r.token);
                  setToken(r.token);
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : 'That code did not work.');
                }
              }}
            >
              <p class="f-muted">Code sent to {sent}.</p>
              <label class="f-field">
                <span>6-digit code</span>
                <input class="f-code" inputMode="numeric" maxLength={6} value={code} onInput={(e) => setCode((e.target as HTMLInputElement).value.replace(/\D/g, ''))} />
              </label>
              <button class="f-btn f-btn--primary" disabled={code.length !== 6}>
                Show me
              </button>
            </form>
          )}
          {error && <p class="f-error">{error}</p>}
        </div>
        <p class="f-privacy">
          <Icon name="shield" size={16} /> Got an invite link from a member? Just open it — no code needed.
        </p>
      </div>
    );

  return (
    <div class="f-public" {...noCopy}>
      <div class="f-watermark" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <span key={i}>Shared privately · Mindful Martial Arts · until {time(data.expiresAt)}</span>
        ))}
      </div>
      <div class="f-page">
        <header class="f-hello">
          <div>
            <p class="f-hello__sub">Mindful Martial Arts · Kihei</p>
            <h1>Who trains here</h1>
          </div>
          <Logo size={40} />
        </header>
        <p class="f-muted">
          {data.students.length} {data.students.length === 1 ? 'member' : 'members'} chose to say hello. Your access ends at {time(data.expiresAt)} HST.
        </p>
        <div class="f-roster">
          {data.students.map((s) => (
            <div class="f-person" key={s.handle}>
              <span class="f-avatar" style={{ width: 64, height: 64, fontSize: 22 }}>
                {s.photoUrl ? <img src={s.photoUrl} alt="" draggable={false} /> : <span>{s.name.split(' ').map((w) => w.charAt(0)).join('').slice(0, 2)}</span>}
              </span>
              <strong>{s.name}</strong>
              {s.className && <small>{s.className}</small>}
              {s.rank && <BeltBar rank={s.rank} class="f-person__belt" />}
              {s.recommend && (
                <button class="f-btn f-btn--small" onClick={() => setAsk(s)}>
                  Ask for a recommendation
                </button>
              )}
              {s.reviewUrl && (
                <a class="f-link f-link--small" href={s.reviewUrl} target="_blank" rel="noopener noreferrer nofollow">
                  Read their Google review
                </a>
              )}
            </div>
          ))}
        </div>
        <p class="f-fine f-center">Shown only with each family's permission. Please don't screenshot or share. Book a free trial at mindfulmartialarts.com.</p>
      </div>
      {ask && <AskSheet entry={ask} token={token} onClose={() => setAsk(null)} />}
    </div>
  );
}

function AskSheet({ entry, token, onClose }: { entry: RosterEntry; token: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [contact, setContact] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={done ? 'Mahalo!' : `Ask ${entry.name.split(' ')[0]}'s family`} onClose={onClose}>
      {done ? (
        <div class="f-flow">
          <p class="f-muted">We passed your note along. If they're happy to chat, the studio will introduce you. Your number stays private, and so does theirs.</p>
          <p class="f-signoff">- Mindful Martial Arts team</p>
        </div>
      ) : (
        <form
          class="f-flow"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await prospect.recommend(token, entry.handle, name, note, contact);
              setDone(true);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : 'Please try again.');
            }
          }}
        >
          <label class="f-field">
            <span>Your first name</span>
            <input value={name} maxLength={60} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          <label class="f-field">
            <span>What would you like to ask? (optional)</span>
            <textarea rows={3} maxLength={300} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} />
          </label>
          <label class="f-field">
            <span>Mobile or email, so the studio can introduce you (optional)</span>
            <input value={contact} maxLength={120} autoComplete="tel" onInput={(e) => setContact((e.target as HTMLInputElement).value)} />
          </label>
          <p class="f-fine">Only the studio sees this. The family never gets your number, and you never get theirs.</p>
          {error && <p class="f-error">{error}</p>}
          <button class="f-btn f-btn--primary" disabled={!name.trim()}>
            Send through the studio
          </button>
        </form>
      )}
    </Sheet>
  );
}

function viewerId(): string {
  let v = localStorage.getItem('mima-viewer');
  if (!v) {
    const a = new Uint8Array(18);
    crypto.getRandomValues(a);
    v = btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem('mima-viewer', v);
  }
  return v;
}

export function VerifyPage({ token }: { token: string }) {
  const [rec, setRec] = useState<VerifiedRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    prospect
      .verify(token, viewerId())
      .then(setRec)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'This link could not be checked.'));
  }, [token]);
  if (error)
    return (
      <div class="f-verify">
        <div class="f-verify__card">
          <Logo size={48} />
          <h1>Link not available</h1>
          <p class="f-muted">{error}</p>
        </div>
      </div>
    );
  if (!rec) return <div class="f-splash"><Logo size={64} /></div>;
  return (
    <div class="f-verify" {...noCopy}>
      <div class="f-verify__card">
        <div class="f-verify__badge">
          <Icon name="shield" size={20} /> Verified by {rec.verifiedBy}
        </div>
        <div class="f-verify__head">
          <span class="f-avatar" style={{ width: 84, height: 84, fontSize: 30 }}>
            {rec.student.photoUrl ? <img src={rec.student.photoUrl} alt="" draggable={false} /> : <span>{rec.student.name.split(' ').map((w) => w.charAt(0)).join('').slice(0, 2)}</span>}
          </span>
          <div>
            <h1>{rec.student.name}</h1>
            {rec.tenure && <p class="f-muted">Training {rec.tenure}{rec.memberSince ? ` · since ${prettyDate(rec.memberSince, { weekday: false })}, ${rec.memberSince.slice(0, 4)}` : ''}</p>}
          </div>
        </div>
        {rec.currentRank && (
          <div class="f-verify__rank">
            <BeltBar rank={rec.currentRank} />
            <strong>{rec.currentRank}</strong>
          </div>
        )}
        <div class="f-stats">
          {rec.classesAttended != null && (
            <div>
              <strong>{rec.classesAttended}</strong>
              <span>classes attended</span>
            </div>
          )}
          <div>
            <strong>{rec.promotions.length}</strong>
            <span>promotions</span>
          </div>
          {rec.assistantHours != null && (
            <div>
              <strong>{rec.assistantHours}</strong>
              <span>assistant hours{rec.assistantHoursSince ? ' ' + rec.assistantHoursSince : ''}</span>
            </div>
          )}
        </div>
        {rec.promotions.length > 0 && (
          <section>
            <h2>Promotions</h2>
            <ol class="f-timeline">
              {[...rec.promotions].reverse().map((p) => (
                <li key={p.date}>
                  <span>{prettyDate(p.date, { weekday: false })}, {p.date.slice(0, 4)}</span>
                  <strong>{p.rank}</strong>
                </li>
              ))}
            </ol>
          </section>
        )}
        {(rec.awards.length > 0 || rec.achievements.length > 0) && (
          <section>
            <h2>Awards & achievements</h2>
            <ul class="f-ticks">
              {[...rec.awards, ...rec.achievements].map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>
        )}
        {rec.beltGuide && (
          <p class="f-verify__guide">
            <a class="f-btn f-btn--soft" href="/v/belts" target="_blank" rel="noopener noreferrer">
              <Icon name="external" size={18} /> How belts and stripes work
            </a>
          </p>
        )}
        <footer class="f-verify__foot">
          <span>Prepared for {rec.recipient}</span>
          <span>
            Issued {new Date(rec.issuedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Pacific/Honolulu' })} · expires {new Date(rec.expiresAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' })} HST
          </span>
          <span>Verification ID {rec.verificationId}</span>
        </footer>
      </div>
    </div>
  );
}

/** Phase 11: public explainer at /v/belts. Text comes from server/family/content/beltGuide.mjs only. */
export function BeltGuidePage() {
  const [g, setG] = useState<BeltGuide | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    document.title = 'How belts and stripes work';
    const m = document.createElement('meta');
    m.name = 'robots';
    m.content = 'noindex';
    document.head.appendChild(m);
    prospect.beltGuide().then(setG).catch(() => setFailed(true));
    return () => m.remove();
  }, []);
  if (failed)
    return (
      <div class="f-verify">
        <div class="f-verify__card">
          <Logo size={48} />
          <h1>Not available</h1>
          <p class="f-muted">This page could not be loaded right now.</p>
        </div>
      </div>
    );
  if (!g) return <div class="f-splash"><Logo size={64} /></div>;
  return (
    <div class="f-verify">
      <article class="f-verify__card f-beltguide">
        {g.draft && (
          <p class="f-beltguide__draft" role="note">
            <strong>Draft.</strong> The marked lines below are placeholders. Nothing here is a real timeline or requirement yet.
          </p>
        )}
        <Logo size={44} />
        <h1>{g.title}</h1>
        <p class={g.intro.includes(g.marker) ? 'f-beltguide__ph' : ''}>{g.intro}</p>
        {g.sections.map((s) => (
          <section key={s.id}>
            <h2>{s.title}</h2>
            <p class={s.body.includes(g.marker) ? 'f-beltguide__ph' : ''}>{s.body}</p>
          </section>
        ))}
      </article>
    </div>
  );
}
