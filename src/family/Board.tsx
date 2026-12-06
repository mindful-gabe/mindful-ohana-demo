// Phase 4 guardian screens: studio events with RSVP per child, and the Opportunities board.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, board, EVENT_KIND_EMOJI, EVENT_KIND_LABEL, OPP_TYPE_LABEL, type Opportunity, type RsvpStatus, type StudioEvent } from './api';
import { prettyDate } from './domain';
import { Icon } from './icons';
import { config, me, refreshRequests, screen, showToast } from './store';
import { Chip, Sheet } from './ui';

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Please try again.');
export const fmtTime = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const RSVP_LABEL: Record<RsvpStatus, string> = { going: 'Going', maybe: 'Maybe', no: "Can't go", waitlist: 'Waitlist' };

function Back() {
  return (
    <button class="f-back" onClick={() => (screen.value = { name: 'tab' })}>
      <Icon name="back" /> Back
    </button>
  );
}

export function EventCard({ e, onChange }: { e: StudioEvent; onChange: (e: StudioEvent) => void }) {
  async function answer(studentId: string, status: RsvpStatus | null) {
    try {
      const r = await board.rsvp(e.id, studentId, status);
      onChange(r.event);
      const c = r.event.children.find((x) => x.studentId === studentId);
      showToast(c?.rsvp === 'waitlist' ? `It's full, so ${c.firstName} is on the waitlist. We'll let you know.` : 'Mahalo! Saved.');
    } catch (err) {
      showToast(msg(err));
    }
  }
  return (
    <section class="f-card k-event b-event" aria-label={`${e.title}, ${prettyDate(e.date)}`}>
      <div class="k-event__date" aria-hidden="true">
        <span>{new Date(e.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</span>
        <strong>{e.date.slice(8)}</strong>
      </div>
      <div class="k-event__body">
        <span class="b-kind">{EVENT_KIND_EMOJI[e.kind]} {EVENT_KIND_LABEL[e.kind] || 'Studio event'}</span>
        <h2>{e.title}</h2>
        <p class="f-muted">{prettyDate(e.date)} · {fmtTime(e.time)}{e.endTime ? `–${fmtTime(e.endTime)}` : ''} · {e.place}</p>
        {e.details && <p class="b-details">{e.details}</p>}
        <small class="f-muted">
          {e.ages} · {e.going} going{e.capacity ? ` of ${e.capacity}` : ''}{e.rsvpBy ? ` · RSVP by ${prettyDate(e.rsvpBy)}` : ''}
        </small>
        {e.children.map((c) => (
          <div class="b-rsvp" role="group" aria-label={`RSVP for ${c.firstName}`} key={c.studentId}>
            <strong>{c.firstName}</strong>
            {e.closed ? (
              <span class="f-muted">{c.rsvp ? RSVP_LABEL[c.rsvp] : 'RSVPs closed'}</span>
            ) : (
              <div class="b-rsvp__btns">
                {(['going', 'maybe', 'no'] as const).map((st) => (
                  <button key={st} class={`f-chip b-chip ${c.rsvp === st || (st === 'going' && c.rsvp === 'waitlist') ? 'is-on' : ''}`} aria-pressed={c.rsvp === st || (st === 'going' && c.rsvp === 'waitlist')} onClick={() => answer(c.studentId, c.rsvp === st ? null : st)}>
                    {st === 'going' && c.rsvp === 'waitlist' ? 'Waitlist' : RSVP_LABEL[st]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function StudioEventsScreen() {
  const [events, setEvents] = useState<StudioEvent[] | null>(null);
  useEffect(() => {
    board.events().then((r) => setEvents(r.events)).catch((e) => showToast(msg(e)));
  }, []);
  return (
    <div class="f-page">
      <Back />
      <header class="f-title">
        <h1>Studio events</h1>
        <p class="f-muted">Open mats, belt tests, potlucks and tournaments. RSVP for each keiki; kids see the ones you say yes to in their app.</p>
      </header>
      {events?.length === 0 && <p class="f-empty">Nothing on the calendar yet. Check back soon!</p>}
      {events?.map((e) => <EventCard key={e.id} e={e} onChange={(n) => setEvents((l) => l!.map((x) => (x.id === n.id ? n : x)))} />)}
    </div>
  );
}

/** Home-screen teaser: the next studio event that includes this family. */
export function NextStudioEvent() {
  const [e, setE] = useState<StudioEvent | null>(null);
  useEffect(() => {
    board.events().then((r) => setE(r.events[0] || null)).catch(() => {});
  }, []);
  if (!e) return null;
  return (
    <section class="f-section">
      <div class="f-section__head">
        <h2>Coming up at the studio</h2>
        <button class="f-link" onClick={() => (screen.value = { name: 'studioEvents' })}>All events</button>
      </div>
      <EventCard e={e} onChange={setE} />
    </section>
  );
}

const CATS = [
  { id: 'schools', label: 'Alternative schools and programs', blurb: 'Partner alternative schools, enrichment programs, homeschool classes and camps.' },
  { id: 'business', label: 'Local business opportunities for kids', blurb: 'Apprenticeships, kid-run markets, workshops and job shadows with local businesses. A grown-up is always involved.' },
] as const;

export function OpportunitiesScreen() {
  const [data, setData] = useState<Awaited<ReturnType<typeof board.opportunities>> | null>(null);
  const [cat, setCat] = useState<'schools' | 'business'>('schools');
  const [open, setOpen] = useState<Opportunity | null>(null);
  const [suggest, setSuggest] = useState(false);
  const load = () => board.opportunities().then(setData).catch((e) => showToast(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const list = (data?.opportunities || []).filter((o) => o.category === cat);
  const c = CATS.find((x) => x.id === cat)!;
  return (
    <div class="f-page">
      <Back />
      <header class="f-title">
        <h1>Opportunities</h1>
        <p class="f-muted">For grown-ups. Every listing is checked by the studio first. Tap “I'm interested” and {config.value?.studio.adminName || 'the studio'} will connect you; nobody gets your number.</p>
      </header>
      <div class="f-seg" role="group" aria-label="Kind of opportunity">
        {CATS.map((x) => (
          <button key={x.id} aria-pressed={cat === x.id} class={cat === x.id ? 'is-on' : ''} onClick={() => setCat(x.id)}>{x.id === 'schools' ? 'Schools & programs' : 'Local business'}</button>
        ))}
      </div>
      <h2 class="b-cat">{c.label}</h2>
      <p class="f-fine">{c.blurb}</p>
      {data && list.length === 0 && <p class="f-empty">No listings here yet.</p>}
      {list.map((o) => (
        <button key={o.id} class="f-card b-opp" onClick={() => setOpen(o)} aria-label={`${o.title}, ${o.org}`}>
          <span class="b-kind">{OPP_TYPE_LABEL[o.type] || 'Opportunity'} · ages {o.ageMin}–{o.ageMax}</span>
          <strong class="b-opp__title">{o.title}</strong>
          <span class="f-muted">{o.org}{o.area ? ` · ${o.area}` : ''}</span>
          <span>{o.summary}</span>
          <span class="b-opp__more">Details <Icon name="chevron" size={16} /></span>
        </button>
      ))}
      <section class="f-card">
        <h2>Know a great program or business?</h2>
        <p class="f-muted">Suggest a listing. The studio checks it before anyone sees it.</p>
        <button class="f-btn f-btn--soft" onClick={() => setSuggest(true)}>Suggest a listing</button>
        {!!data?.submitted.length && (
          <ul class="b-mine">
            {data.submitted.map((s) => <li key={s.id}>{s.title}: <strong>{s.status === 'pending' ? 'waiting for the studio' : s.status}</strong></li>)}
          </ul>
        )}
      </section>
      {open && <OppSheet o={open} onClose={() => setOpen(null)} />}
      {suggest && <SuggestSheet category={cat} onClose={() => (setSuggest(false), load())} />}
    </div>
  );
}

function OppSheet({ o, onClose }: { o: Opportunity; onClose: () => void }) {
  const kids = me.value?.children || [];
  const [who, setWho] = useState<string | null>(kids.length === 1 ? kids[0].id : null);
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  return (
    <Sheet title={o.title} onClose={onClose}>
      {done ? (
        <div class="f-done">
          <Icon name="check" size={36} />
          <h3>Mahalo!</h3>
          <p class="f-muted">We'll reach out to {o.org} and get back to you. You can see this under Requests.</p>
          <button class="f-btn f-btn--primary" onClick={onClose}>Done</button>
        </div>
      ) : (
        <div class="f-flow">
          <p class="b-kind">{OPP_TYPE_LABEL[o.type]} · ages {o.ageMin}–{o.ageMax}</p>
          <p><strong>{o.org}</strong>{o.area ? ` · ${o.area}` : ''}</p>
          <p>{o.summary}</p>
          {o.details && <p class="b-details">{o.details}</p>}
          <dl class="b-kv">
            {o.when && <div><dt>When</dt><dd>{o.when}</dd></div>}
            {o.cost && <div><dt>Cost</dt><dd>{o.cost}</dd></div>}
            {o.website && <div><dt>Website</dt><dd><a href={o.website} target="_blank" rel="noopener noreferrer">{new URL(o.website).hostname}</a></dd></div>}
          </dl>
          <p class="f-fine">Listed {o.source === 'member' ? `by ${o.submitterName}, a MiMA family,` : 'by the studio'} and checked by the MiMA team.</p>
          {kids.length > 1 && (
            <div class="f-chips" role="group" aria-label="For which child?">
              {kids.map((k) => <Chip key={k.id} on={who === k.id} onClick={() => setWho(who === k.id ? null : k.id)}>{k.firstName}</Chip>)}
            </div>
          )}
          <label class="f-field"><span>Anything we should know? (optional)</span><textarea rows={2} maxLength={500} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} /></label>
          <button class="f-btn f-btn--primary" onClick={async () => {
            try {
              await board.interest(o.id, who, note);
              setDone(true);
              refreshRequests().catch(() => {});
            } catch (err) {
              showToast(msg(err));
            }
          }}>I'm interested</button>
        </div>
      )}
    </Sheet>
  );
}

function SuggestSheet({ category, onClose }: { category: 'schools' | 'business'; onClose: () => void }) {
  const [f, setF] = useState({ category, type: category === 'schools' ? 'enrichment' : 'apprenticeship', title: '', org: '', summary: '', details: '', area: '', when: '', cost: '', website: '', ageMin: '8', ageMax: '14' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  const types = f.category === 'schools' ? ['alternative_school', 'enrichment', 'homeschool_class', 'camp'] : ['apprenticeship', 'kid_market', 'workshop', 'job_shadow', 'volunteer', 'other'];
  return (
    <Sheet title="Suggest a listing" onClose={onClose}>
      <form class="f-flow" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await board.suggest({ ...f, ageMin: Number(f.ageMin), ageMax: Number(f.ageMax) });
          showToast('Sent to the studio. It shows up once a coach checks it.');
          onClose();
        } catch (err) {
          setError(msg(err));
        }
      }}>
        <div class="f-seg" role="group" aria-label="Category">
          {CATS.map((x) => <button type="button" key={x.id} aria-pressed={f.category === x.id} class={f.category === x.id ? 'is-on' : ''} onClick={() => setF({ ...f, category: x.id, type: x.id === 'schools' ? 'enrichment' : 'apprenticeship' })}>{x.id === 'schools' ? 'School / program' : 'Local business'}</button>)}
        </div>
        <div class="f-chips" role="group" aria-label="Type">
          {types.map((t) => <Chip key={t} on={f.type === t} onClick={() => setF({ ...f, type: t })}>{OPP_TYPE_LABEL[t]}</Chip>)}
        </div>
        <label class="f-field"><span>Title</span><input value={f.title} maxLength={80} onInput={set('title')} placeholder="Keiki farmers market stall" /></label>
        <label class="f-field"><span>Organization or business</span><input value={f.org} maxLength={80} onInput={set('org')} /></label>
        <label class="f-field"><span>One-line summary</span><input value={f.summary} maxLength={200} onInput={set('summary')} /></label>
        <label class="f-field"><span>Details (optional)</span><textarea rows={3} maxLength={1200} value={f.details} onInput={set('details')} /></label>
        <div class="b-two">
          <label class="f-field"><span>Youngest age</span><input type="number" min={3} max={18} value={f.ageMin} onInput={set('ageMin')} /></label>
          <label class="f-field"><span>Oldest age</span><input type="number" min={3} max={18} value={f.ageMax} onInput={set('ageMax')} /></label>
        </div>
        <label class="f-field"><span>Area (town, not an address)</span><input value={f.area} maxLength={60} onInput={set('area')} placeholder="Kihei" /></label>
        <label class="f-field"><span>When (optional)</span><input value={f.when} maxLength={80} onInput={set('when')} placeholder="Saturdays, 8–11 AM" /></label>
        <label class="f-field"><span>Cost (optional)</span><input value={f.cost} maxLength={60} onInput={set('cost')} placeholder="Free" /></label>
        <label class="f-field"><span>Website (optional, https://)</span><input type="url" inputMode="url" value={f.website} maxLength={300} onInput={set('website')} /></label>
        <p class="f-fine">Please leave out phone numbers, emails and street addresses. Families ask through the studio.</p>
        {error && <p class="f-error" role="alert">{error}</p>}
        <button class="f-btn f-btn--primary" disabled={!f.title.trim() || !f.org.trim() || !f.summary.trim()}>Send to the studio</button>
      </form>
    </Sheet>
  );
}
