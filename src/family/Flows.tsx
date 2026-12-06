// Request sheets. Every billing-touching action is a REQUEST to the studio; the copy says so plainly.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type Child, type FamilyRequest, type ProfileView, type RequestType } from './api';
import { addDays, prettyDate, timeMinutes, upcomingDates } from './domain';
import { Icon } from './icons';
import { classes, config, flow, home, hstNowMinutes, me, refreshRequests } from './store';
import { Avatar, Chip, Sheet, sortedChildren } from './ui';

const TITLES: Record<string, string> = {
  makeup: 'Book a make-up',
  absence: "We'll miss class",
  pause: 'Pause a membership',
  class_switch: 'Change classes',
  class_add: 'Add a class',
  class_drop: 'Drop a class',
  cancel: 'Stop a membership',
  cancel_intro: 'Thinking about stopping?',
  card_update: 'Update your card',
  gi_order: 'Order a gi',
  trial: 'Bring a friend for a free trial',
  question: 'Message the studio',
  contact_prefs: 'Contact preferences',
  profile_change: 'Update your details',
};

export function Flows() {
  const f = flow.value!;
  const [done, setDone] = useState<FamilyRequest | null>(null);
  const close = () => (flow.value = null);
  if (done) return <Done req={done} onClose={close} />;
  return (
    <Sheet title={TITLES[f.type]} onClose={close}>
      <FlowBody key={f.type + (f.childId ?? '')} onDone={setDone} />
    </Sheet>
  );
}

function useSubmit(onDone: (r: FamilyRequest) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(type: RequestType, studentId: string | null, payload: Record<string, unknown>, note = '') {
    setBusy(true);
    setError(null);
    try {
      const r = await api.submit(type, studentId, payload, note);
      await refreshRequests();
      onDone(r.request);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

function KidPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const kids = sortedChildren(me.value!.children);
  if (kids.length <= 1) return null;
  return (
    <div class="f-kidpick" role="radiogroup" aria-label="Who is this for?">
      {kids.map((k) => (
        <button type="button" key={k.id} role="radio" aria-checked={value === k.id} class={`f-kidpick__item ${value === k.id ? 'is-on' : ''}`} onClick={() => onChange(k.id)}>
          <Avatar child={k} size={44} />
          <span>{k.firstName}</span>
        </button>
      ))}
    </div>
  );
}

function Note({ value, onInput, label = 'Anything we should know? (optional)' }: { value: string; onInput: (v: string) => void; label?: string }) {
  return (
    <label class="f-field">
      <span>{label}</span>
      <textarea rows={2} maxLength={500} value={value} onInput={(e) => onInput((e.target as HTMLTextAreaElement).value)} />
    </label>
  );
}

function Billing() {
  return (
    <p class="f-assure">
      <Icon name="shield" size={18} /> This is a request. {config.value?.studio.adminName} confirms it with you before anything in your membership or billing changes.
    </p>
  );
}

function Submit({ busy, disabled, label, error }: { busy: boolean; disabled?: boolean; label: string; error: string | null }) {
  return (
    <>
      {error && (
        <p class="f-error" role="alert">
          {error}
        </p>
      )}
      <button class="f-btn f-btn--primary" disabled={busy || disabled}>
        {busy ? 'Sending…' : label}
      </button>
    </>
  );
}

function FlowBody({ onDone }: { onDone: (r: FamilyRequest) => void }) {
  const f = flow.value!;
  const m = me.value!;
  const kids = sortedChildren(m.children);
  const [childId, setChildId] = useState<string | null>(f.childId ?? (kids.length === 1 ? kids[0].id : kids[0]?.id ?? null));
  const child: Child | undefined = kids.find((k) => k.id === childId);
  const { busy, error, submit } = useSubmit(onDone);
  const [note, setNote] = useState('');
  const today = m.today;
  const nowM = hstNowMinutes();

  switch (f.type) {
    case 'makeup': {
      const preset = f.enrollmentId && classes.value.some((c) => c.id === f.enrollmentId) ? f.enrollmentId : null;
      return <Makeup child={child} setChildId={setChildId} childId={childId} preset={preset} submit={submit} busy={busy} error={error} />;
    }
    case 'absence': {
      const dates = (child?.enrollments ?? [])
        .flatMap((e) => upcomingDates(e.day, today, 3, nowM - 60, e.time).map((d) => ({ d, e })))
        .sort((a, b) => a.d.localeCompare(b.d) || timeMinutes(a.e.time) - timeMinutes(b.e.time))
        .slice(0, 4);
      const want = f.date ? dates.findIndex((x) => x.d === f.date && (!f.classId || x.e.classId === f.classId)) : -1;
      return <Absence key={childId} child={child} childId={childId} setChildId={setChildId} dates={dates} initial={want >= 0 ? want : null} submit={submit} busy={busy} error={error} />;
    }
    case 'pause':
      return <Pause child={child} childId={childId} setChildId={setChildId} submit={submit} busy={busy} error={error} today={today} />;
    case 'class_switch':
    case 'class_add':
      return <Switch mode={f.type} enrollmentId={f.enrollmentId} child={child} childId={childId} setChildId={setChildId} submit={submit} busy={busy} error={error} today={today} />;
    case 'cancel_intro':
      return (
        <div class="f-flow">
          <p class="f-lead">We'd miss you on the mat. Whatever's going on, we're glad you trained with us.</p>
          <p class="f-muted">Lots of families take a short pause for travel, school or a busy season, and come back right where they left off.</p>
          <button class="f-btn f-btn--primary" onClick={() => (flow.value = { type: 'pause', childId: childId ?? undefined })}>
            Pause instead
          </button>
          <button class="f-btn f-btn--ghost" onClick={() => (flow.value = { type: 'cancel', childId: childId ?? undefined })}>
            Continue to stop
          </button>
        </div>
      );
    case 'cancel':
      return <Cancel child={child} childId={childId} setChildId={setChildId} submit={submit} busy={busy} error={error} today={today} />;
    case 'card_update':
      return (
        <form
          class="f-flow"
          onSubmit={(e) => {
            e.preventDefault();
            submit('card_update', null, {}, note);
          }}
        >
          <p class="f-lead">For your safety, card numbers never go through this app.</p>
          <p class="f-muted">We'll send you a secure link from our billing system (Spark Membership), where you can enter the new card yourself.</p>
          <Note value={note} onInput={setNote} />
          <Submit busy={busy} error={error} label="Send me a secure link" />
        </form>
      );
    case 'gi_order':
      return <Gi child={child} childId={childId} setChildId={setChildId} submit={submit} busy={busy} error={error} />;
    case 'trial':
      return <Trial submit={submit} busy={busy} error={error} today={today} />;
    case 'question':
      return (
        <form
          class="f-flow"
          onSubmit={(e) => {
            e.preventDefault();
            submit('question', null, { topic: 'general', text: note });
          }}
        >
          <Note value={note} onInput={setNote} label="Your message" />
          <p class="f-fine">A coach checks every reply before it's sent to you.</p>
          <Submit busy={busy} error={error} disabled={!note.trim()} label="Send" />
        </form>
      );
    case 'profile_change':
      return <ProfileChange onDone={onDone} />;
    case 'contact_prefs':
      return <Prefs submit={submit} busy={busy} error={error} />;
    default:
      return null;
  }
}

type SubmitFn = (type: RequestType, studentId: string | null, payload: Record<string, unknown>, note?: string) => Promise<void>;
interface Common {
  child?: Child;
  childId: string | null;
  setChildId: (id: string) => void;
  submit: SubmitFn;
  busy: boolean;
  error: string | null;
}

function Makeup({ child, childId, setChildId, preset, submit, busy, error }: Common & { preset: string | null }) {
  const m = me.value!;
  const [classId, setClassId] = useState<string | null>(preset);
  const [date, setDate] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [showAll, setShowAll] = useState(false);
  const mine = new Set((child?.enrollments ?? []).map((e) => e.classId));
  // Same program first (a Samurai Squad kid sees Samurai Squad classes); "Show all classes" opens the rest.
  const programs = new Set(classes.value.filter((c) => mine.has(c.id)).map((c) => c.title));
  const sorted = classes.value.filter((c) => !mine.has(c.id)).sort((a, b) => 'MonTueWedThuFriSatSun'.indexOf(a.day ?? '') - 'MonTueWedThuFriSatSun'.indexOf(b.day ?? '') || timeMinutes(a.time) - timeMinutes(b.time));
  const fit = sorted.filter((c) => programs.has(c.title));
  const list = showAll || !fit.length ? sorted : fit;
  const cls = classes.value.find((c) => c.id === classId);
  const dates = cls ? upcomingDates(cls.day, m.today, 4, hstNowMinutes(), cls.time) : [];
  const instant = config.value?.flags.selfServeMakeups && cls && (cls.spotsOpen ?? 0) > 0;
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (childId && classId && date) submit('makeup', childId, { classId, date }, note);
      }}
    >
      <KidPicker value={childId} onChange={setChildId} />
      <h3 class="f-step-title">Which class?</h3>
      <div class="f-classpick">
        {list.map((c) => (
          <button type="button" key={c.id} class={`f-classpick__item ${classId === c.id ? 'is-on' : ''}`} onClick={() => (setClassId(c.id), setDate(null))}>
            <strong>
              {c.day} {c.time}
            </strong>
            <span>{c.title}</span>
            <small class={c.spotsOpen === 0 ? 'is-full' : ''}>{c.spotsOpen === 0 ? 'Full — ask anyway' : c.spotsOpen != null ? `${c.spotsOpen} spot${c.spotsOpen === 1 ? '' : 's'} open` : c.ageGroup}</small>
          </button>
        ))}
      </div>
      {fit.length > 0 && fit.length < sorted.length && (
        <button type="button" class="f-link f-link--small" onClick={() => setShowAll(!showAll)}>
          {showAll ? `Only ${[...programs].join(' / ')} classes` : 'Show all classes'}
        </button>
      )}
      {cls && (
        <>
          <h3 class="f-step-title">Which day?</h3>
          <div class="f-chips">
            {dates.map((d) => (
              <Chip key={d} on={date === d} onClick={() => setDate(d)}>
                {d === m.today ? 'Today' : d === addDays(m.today, 1) ? 'Tomorrow' : prettyDate(d)}
              </Chip>
            ))}
          </div>
        </>
      )}
      <Note value={note} onInput={setNote} />
      <Submit busy={busy} error={error} disabled={!childId || !classId || !date} label={instant ? 'Book it' : 'Request this make-up'} />
    </form>
  );
}

function Absence({ child, childId, setChildId, dates, initial, submit, busy, error }: Common & { dates: { d: string; e: { classId: string; className: string | null } }[]; initial?: number | null }) {
  const [pick, setPick] = useState<number | null>(initial ?? (dates.length ? 0 : null));
  const [reason, setReason] = useState<'sick' | 'travel' | 'school' | 'other'>('sick');
  const [note, setNote] = useState('');
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (pick == null || !childId) return;
        submit('absence', childId, { date: dates[pick].d, classId: dates[pick].e.classId, reason }, note);
      }}
    >
      <KidPicker value={childId} onChange={setChildId} />
      <h3 class="f-step-title">Which class will {child?.firstName ?? 'they'} miss?</h3>
      <div class="f-chips f-chips--col">
        {dates.map((x, i) => (
          <Chip key={x.d + x.e.classId} on={pick === i} onClick={() => setPick(i)}>
            {prettyDate(x.d)} · {x.e.className}
          </Chip>
        ))}
        {!dates.length && <p class="f-muted">No upcoming classes found.</p>}
      </div>
      <h3 class="f-step-title">Why? (helps the coach plan)</h3>
      <div class="f-chips">
        {(['sick', 'travel', 'school', 'other'] as const).map((r) => (
          <Chip key={r} on={reason === r} onClick={() => setReason(r)}>
            {{ sick: 'Not feeling well', travel: 'Traveling', school: 'School thing', other: 'Something else' }[r]}
          </Chip>
        ))}
      </div>
      <Note value={note} onInput={setNote} />
      <p class="f-fine">Want to make it up? You can book a make-up right after this.</p>
      <Submit busy={busy} error={error} disabled={pick == null} label="Let the coach know" />
    </form>
  );
}

function DateField({ label, value, onInput, min }: { label: string; value: string; onInput: (v: string) => void; min: string }) {
  return (
    <label class="f-field">
      <span>{label}</span>
      <input type="date" value={value} min={min} onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
    </label>
  );
}

function Pause({ child, childId, setChildId, submit, busy, error, today }: Common & { today: string }) {
  const [start, setStart] = useState(addDays(today, 7));
  const [end, setEnd] = useState(addDays(today, 35));
  const [reason, setReason] = useState('');
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (childId) submit('pause', childId, { startDate: start, endDate: end, reason });
      }}
    >
      <KidPicker value={childId} onChange={setChildId} />
      <div class="f-two">
        <DateField label="Last class before the pause" value={start} min={today} onInput={setStart} />
        <DateField label="Back on the mat" value={end} min={start} onInput={setEnd} />
      </div>
      <label class="f-field">
        <span>What's happening? (optional)</span>
        <input value={reason} maxLength={200} placeholder="Family trip, school play, injury…" onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
      </label>
      <Billing />
      <Submit busy={busy} error={error} disabled={!childId || !start || !end} label={`Request a pause${child ? ' for ' + child.firstName : ''}`} />
    </form>
  );
}

function Switch({ mode, enrollmentId, child, childId, setChildId, submit, busy, error, today }: Common & { mode: 'class_switch' | 'class_add'; enrollmentId?: string; today: string }) {
  const [kind, setKind] = useState<'class_switch' | 'class_add'>(mode);
  const enr = child?.enrollments ?? [];
  const [from, setFrom] = useState<string | null>(enrollmentId ?? enr[0]?.id ?? null);
  const [to, setTo] = useState<string | null>(null);
  const [start, setStart] = useState(addDays(today, 7));
  const mine = new Set(enr.map((e) => e.classId));
  const list = classes.value.filter((c) => !mine.has(c.id)).sort((a, b) => 'MonTueWedThuFriSatSun'.indexOf(a.day ?? '') - 'MonTueWedThuFriSatSun'.indexOf(b.day ?? '') || timeMinutes(a.time) - timeMinutes(b.time));
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (!childId || !to) return;
        if (kind === 'class_switch' && from) submit('class_switch', childId, { fromEnrollmentId: from, toClassId: to, startDate: start });
        else submit('class_add', childId, { toClassId: to, startDate: start });
      }}
    >
      <KidPicker value={childId} onChange={setChildId} />
      <div class="f-seg" role="tablist">
        <button type="button" class={kind === 'class_switch' ? 'is-on' : ''} onClick={() => setKind('class_switch')} disabled={!enr.length}>
          Switch a class
        </button>
        <button type="button" class={kind === 'class_add' ? 'is-on' : ''} onClick={() => setKind('class_add')}>
          Add a class
        </button>
      </div>
      {kind === 'class_switch' && (
        <>
          <h3 class="f-step-title">Move from</h3>
          <div class="f-chips f-chips--col">
            {enr.map((e) => (
              <Chip key={e.id} on={from === e.id} onClick={() => setFrom(e.id)}>
                {e.className}
              </Chip>
            ))}
          </div>
        </>
      )}
      <h3 class="f-step-title">{kind === 'class_switch' ? 'To' : 'New class'}</h3>
      <div class="f-classpick">
        {list.map((c) => (
          <button type="button" key={c.id} class={`f-classpick__item ${to === c.id ? 'is-on' : ''}`} onClick={() => setTo(c.id)}>
            <strong>
              {c.day} {c.time}
            </strong>
            <span>{c.title}</span>
            <small class={c.spotsOpen === 0 ? 'is-full' : ''}>{c.spotsOpen === 0 ? 'Waitlist' : c.ageGroup}</small>
          </button>
        ))}
      </div>
      <DateField label="Starting" value={start} min={today} onInput={setStart} />
      <Billing />
      <Submit busy={busy} error={error} disabled={!to || (kind === 'class_switch' && !from)} label="Send request" />
    </form>
  );
}

function Cancel({ child, childId, setChildId, submit, busy, error, today }: Common & { today: string }) {
  const [last, setLast] = useState(addDays(today, 30));
  const [reason, setReason] = useState('');
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (childId) submit('cancel', childId, { lastDate: last, reason, triedPause: false });
      }}
    >
      <KidPicker value={childId} onChange={setChildId} />
      <DateField label="Last day of class" value={last} min={today} onInput={setLast} />
      <label class="f-field">
        <span>Would you share why? It helps us grow. (optional)</span>
        <textarea rows={2} maxLength={300} value={reason} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} />
      </label>
      <Billing />
      <Submit busy={busy} error={error} disabled={!childId} label={`Send request${child ? ' for ' + child.firstName : ''}`} />
    </form>
  );
}

const SIZES = { child: ['C00', 'C0', 'C1', 'C2', 'C3', 'C4'], adult: ['A0', 'A1', 'A2', 'A3', 'A4'] };
function Gi({ child, childId, setChildId, submit, busy, error }: Common) {
  const [kind, setKind] = useState<'child' | 'adult'>('child');
  const [size, setSize] = useState<string | null>(null);
  const link = config.value!.studio.giLinks[kind];
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        submit('gi_order', childId, { kind, size: size ?? '', sizeHelp: true });
      }}
    >
      <KidPicker value={childId} onChange={setChildId} />
      <div class="f-seg">
        <button type="button" class={kind === 'child' ? 'is-on' : ''} onClick={() => (setKind('child'), setSize(null))}>
          Kids gi
        </button>
        <button type="button" class={kind === 'adult' ? 'is-on' : ''} onClick={() => (setKind('adult'), setSize(null))}>
          Adult gi
        </button>
      </div>
      <a class="f-btn f-btn--primary" href={link} target="_blank" rel="noopener noreferrer">
        <Icon name="external" size={18} /> Buy on our online store
      </a>
      <p class="f-fine">Checkout happens on the Mindful Martial Arts store (Square). Pick it up at your next class.</p>
      <div class="f-or">
        <span>not sure of the size?</span>
      </div>
      <div class="f-chips">
        {SIZES[kind].map((s) => (
          <Chip key={s} on={size === s} onClick={() => setSize(s)}>
            {s}
          </Chip>
        ))}
      </div>
      <Submit busy={busy} error={error} label={`Ask a coach to size ${child?.firstName ?? 'us'}`} />
    </form>
  );
}

function Trial({ submit, busy, error, today }: { submit: SubmitFn; busy: boolean; error: string | null; today: string }) {
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [age, setAge] = useState('');
  const [classId, setClassId] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const cls = classes.value.find((c) => c.id === classId);
  const list = [...classes.value].sort((a, b) => 'MonTueWedThuFriSatSun'.indexOf(a.day ?? '') - 'MonTueWedThuFriSatSun'.indexOf(b.day ?? '') || timeMinutes(a.time) - timeMinutes(b.time));
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (classId && date) submit('trial', null, { firstName: first, lastName: last, age: age ? Number(age) : null, classId, date });
      }}
    >
      <p class="f-muted">Friends and siblings try a class free. We'll confirm with you before the day.</p>
      <div class="f-two">
        <label class="f-field">
          <span>First name</span>
          <input value={first} onInput={(e) => setFirst((e.target as HTMLInputElement).value)} />
        </label>
        <label class="f-field">
          <span>Last name</span>
          <input value={last} onInput={(e) => setLast((e.target as HTMLInputElement).value)} />
        </label>
      </div>
      <label class="f-field f-field--short">
        <span>Age</span>
        <input type="number" inputMode="numeric" min={3} max={99} value={age} onInput={(e) => setAge((e.target as HTMLInputElement).value)} />
      </label>
      <div class="f-classpick">
        {list.map((c) => (
          <button type="button" key={c.id} class={`f-classpick__item ${classId === c.id ? 'is-on' : ''}`} onClick={() => (setClassId(c.id), setDate(null))}>
            <strong>
              {c.day} {c.time}
            </strong>
            <span>{c.title}</span>
            <small>{c.ageGroup}</small>
          </button>
        ))}
      </div>
      {cls && (
        <div class="f-chips">
          {upcomingDates(cls.day, today, 4, hstNowMinutes(), cls.time).map((d) => (
            <Chip key={d} on={date === d} onClick={() => setDate(d)}>
              {prettyDate(d)}
            </Chip>
          ))}
        </div>
      )}
      <Submit busy={busy} error={error} disabled={!first.trim() || !classId || !date} label="Request a free trial" />
    </form>
  );
}

/** Phase 7: email-only families (no mobile on file) choose email news instead of text toggles they can't use. */
function EmailPrefs({ submit, busy, error, email }: { submit: SubmitFn; busy: boolean; error: string | null; email: string | null }) {
  const [want, setWant] = useState<boolean | null>(null);
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        if (want != null) submit('contact_prefs', null, { email: want });
      }}
    >
      <p class="f-muted">There's no mobile number on your record, so we don't text you. Class changes, closures and replies to your requests come by email{email ? ` to ${email}` : ''}.</p>
      <h3 class="f-step-title" id="f-emailnews">Studio news and offers by email?</h3>
      <div class="f-chips" role="group" aria-labelledby="f-emailnews">
        <Chip on={want === true} onClick={() => setWant(true)}>
          Yes, email me studio news
        </Chip>
        <Chip on={want === false} onClick={() => setWant(false)}>
          No thanks
        </Chip>
      </div>
      <p class="f-fine">{config.value?.studio.adminName} updates your record. You can change this any time.</p>
      <Submit busy={busy} error={error} disabled={want == null} label="Save" />
    </form>
  );
}

function Prefs({ submit, busy, error }: { submit: SubmitFn; busy: boolean; error: string | null }) {
  const reach = home.value?.reach;
  if (reach?.channel === 'email') return <EmailPrefs submit={submit} busy={busy} error={error} email={reach.email} />;
  return <TextPrefs submit={submit} busy={busy} error={error} />;
}

function TextPrefs({ submit, busy, error }: { submit: SubmitFn; busy: boolean; error: string | null }) {
  const cur = me.value!.contactPrefs;
  const [promos, setPromos] = useState(cur.smsPromos);
  const [surveys, setSurveys] = useState(cur.smsSurveys);
  const changed = promos !== cur.smsPromos || surveys !== cur.smsSurveys;
  return (
    <form
      class="f-flow"
      onSubmit={(e) => {
        e.preventDefault();
        const p: Record<string, boolean> = {};
        if (promos !== cur.smsPromos) p.smsPromos = promos;
        if (surveys !== cur.smsSurveys) p.smsSurveys = surveys;
        submit('contact_prefs', null, p);
      }}
    >
      <Toggle label="Studio news & offers by text" on={promos} onChange={setPromos} />
      <Toggle label="Surveys & member support by text" on={surveys} onChange={setSurveys} />
      <p class="f-fine">Class changes, closures and replies to your requests always come through.</p>
      <Submit busy={busy} error={error} disabled={!changed} label="Save" />
    </form>
  );
}

export function Toggle({ label, on, onChange, hint }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} class={`f-toggle ${on ? 'is-on' : ''}`} onClick={() => onChange(!on)}>
      <span class="f-toggle__text">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span class="f-toggle__knob" aria-hidden="true" />
    </button>
  );
}

function Done({ req, onClose }: { req: FamilyRequest; onClose: () => void }) {
  const st = config.value!.studio;
  const instant = req.status === 'done';
  const body =
    req.type === 'absence'
      ? "Thanks for letting us know. Your coach will see it before class. Feel better, or safe travels!"
      : instant
        ? "You're booked. See you on the mat!"
        : req.risk === 'billing'
          ? `${st.adminName} will look at this and get back to you, ${st.replyPromise}. Nothing in your membership or billing changes until she confirms with you.`
          : `We'll confirm with you, ${st.replyPromise}.`;
  return (
    <Sheet title="" onClose={onClose}>
      <div class="f-done">
        <span class="f-done__ico">
          <Icon name="check" size={36} />
        </span>
        <h2>Mahalo!</h2>
        <p class="f-done__sum">{req.summary}</p>
        <p class="f-muted">{body}</p>
        <p class="f-signoff">{st.signOff}</p>
        <button class="f-btn f-btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}

const FIELD_LABEL: Record<string, string> = { firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Mobile phone', smsPromos: 'Studio news & offers by text', smsSurveys: 'Surveys & member support by text' };
const GUARDIAN_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'smsPromos', 'smsSurveys'];
const STUDENT_FIELDS = ['firstName', 'lastName'];

/** Ask for ONE change to a name, contact detail or text preference. Every change goes to Renee; nothing changes until she approves it. */
function ProfileChange({ onDone }: { onDone: (r: FamilyRequest) => void }) {
  const f = flow.value!;
  const st = config.value!.studio;
  const [view, setView] = useState<ProfileView | null>(null);
  const [target, setTarget] = useState<string>(f.target ?? '');
  const [field, setField] = useState<string>(f.field ?? 'firstName');
  const [value, setValue] = useState('');
  const [yes, setYes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.profile().then((v) => {
      setView(v);
      if (!target) setTarget(v.guardians[0]?.slot ?? v.students[0]?.id ?? '');
    }).catch((e) => setError(e instanceof ApiError ? e.message : 'Please try again.'));
  }, []);
  if (!view) return <p class="f-muted">{error ?? 'Loading…'}</p>;
  const isGuardian = /^g\d$/.test(target);
  const fields = isGuardian ? GUARDIAN_FIELDS : STUDENT_FIELDS;
  const pick = fields.includes(field) ? field : 'firstName';
  const isYesNo = pick === 'smsPromos' || pick === 'smsSurveys';
  const people = [...view.guardians.map((g) => ({ id: g.slot, label: `${g.firstName} ${g.lastName}`.trim() || 'Parent' })), ...view.students.map((k) => ({ id: k.id, label: `${k.firstName} ${k.lastName}`.trim() }))];
  async function send(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.submitChange({ target, field: pick, value: isYesNo ? yes : value });
      await refreshRequests();
      onDone(r.request);
    } catch (er) {
      setError(er instanceof ApiError ? er.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form class="f-flow" onSubmit={send}>
      <p class="f-assure">
        <Icon name="shield" size={18} /> This is a request. {st.adminName} reviews every change before it is made. Nothing changes until she approves it.
      </p>
      <label class="f-field">
        <span>Who is it for?</span>
        <select value={target} onChange={(e) => { setTarget((e.target as HTMLSelectElement).value); setValue(''); }}>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </label>
      <label class="f-field">
        <span>What should change?</span>
        <select value={pick} onChange={(e) => { setField((e.target as HTMLSelectElement).value); setValue(''); }}>
          {fields.map((k) => (
            <option key={k} value={k}>{FIELD_LABEL[k]}</option>
          ))}
        </select>
      </label>
      {isYesNo ? (
        <Toggle label={FIELD_LABEL[pick]} on={yes} onChange={setYes} />
      ) : (
        <label class="f-field">
          <span>New {FIELD_LABEL[pick].toLowerCase()}</span>
          <input type={pick === 'email' ? 'email' : pick === 'phone' ? 'tel' : 'text'} inputMode={pick === 'phone' ? 'tel' : undefined} autoComplete="off" maxLength={120} value={value} onInput={(e) => setValue((e.target as HTMLInputElement).value)} />
        </label>
      )}
      {error && <p class="f-error" role="alert">{error}</p>}
      <button class="f-btn f-btn--primary" disabled={busy || (!isYesNo && !value.trim()) || !target}>{busy ? 'Sending…' : 'Send for approval'}</button>
    </form>
  );
}
