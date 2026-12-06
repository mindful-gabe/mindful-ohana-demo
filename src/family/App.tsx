import { useEffect, useRef, useState } from 'preact/hooks';
import { NextStudioEvent, OpportunitiesScreen, StudioEventsScreen } from './Board';
import { SharingScreen, VerifySheet } from './Community';
import { EventsScreen, KidChatsScreen, KidsScreen } from './Kids';
import { api, ApiError, type Child, type ChildDetailResponse } from './api';
import { attendanceSummary, greeting, memberSince, nextClass, prettyDate, tenure, timeMinutes } from './domain';
import { Flows } from './Flows';
import { ClassmateScreen, PhotoScreen, PhotosScreen } from './Photos';
import { BeltJourney } from './BeltJourney';
import { ChildSchedule } from './ChildSchedule';
import { BillingCard } from './BillingCard';
import { MessagesScreen } from './Messages';
import { AttendanceHistoryCard } from './AttendanceHistoryCard';
import { StudioCalendar } from './StudioCalendar';
import { WelcomeCard, WelcomeGuideCard, resetWelcomeCache } from './GuardianWelcome';
import { CalendarLinkCard, MonthAttendance, OfflineBanner, ReachCard, ReachLine, ThisWeek } from './FamilyHome';
import { Icon } from './icons';
import { SignIn } from './SignIn';
import { Welcome } from './Welcome';
import { acceptConsent, authed, booted, classes, config, consented, flow, home, hstNowMinutes, loadAll, me, refreshRequests, requests, screen, showToast, tab, toast, type Tab } from './store';
import { Avatar, BeltProgress, Logo, StatusChip, sortedChildren } from './ui';


export function App() {
  useEffect(() => {
    (async () => {
      try {
        config.value = await api.config();
        try {
          await loadAll();
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 401)) throw e;
        }
      } catch (e) {
        showToast(e instanceof ApiError ? e.message : 'Could not reach the studio.');
      } finally {
        booted.value = true;
      }
    })();
  }, []);

  const [welcome, setWelcome] = useState<'unknown' | 'show' | 'done'>('unknown');
  const signedIn = authed.value && !!me.value;
  // Family photos P1: with FAMILY_FLAG_PHOTOS on, signing in lands on your own child's profile (no feed).
  useEffect(() => {
    if (signedIn && config.value?.flags.photos && screen.value.name === 'tab') screen.value = { name: 'photos' };
  }, [signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    if (!config.value?.flags.invites) return setWelcome('done');
    api.onboarding().then((o) => setWelcome(o.done ? 'done' : 'show')).catch(() => setWelcome('done'));
  }, [signedIn]);

  if (!booted.value) return <Splash />;
  if (!signedIn) return <SignIn />;
  if (welcome === 'unknown') return <Splash />;
  if (welcome === 'show') return <Welcome onDone={() => setWelcome('done')} />;
  if (!consented.value) return <Consent />;
  const s = screen.value;
  return (
    <div class="f-app">
      <FocusOnChange k={`${s.name}:${'id' in s ? s.id : ''}:${tab.value}`} />
      <OfflineBanner />
      <main class="f-main" id="f-main">
        {s.name === 'photos' && config.value?.flags.photos ? <PhotosScreen id={s.id} /> : s.name === 'photo' && config.value?.flags.photos ? <PhotoScreen id={s.id} back={s.back} /> : s.name === 'classmate' && config.value?.flags.photos ? <ClassmateScreen id={s.id} back={s.back} /> : s.name === 'child' ? <ChildScreen id={s.id} /> : s.name === 'sharing' ? <SharingScreen /> : s.name === 'kids' ? <KidsScreen /> : s.name === 'kidChats' ? <KidChatsScreen id={s.id} /> : s.name === 'events' ? <EventsScreen /> : s.name === 'studioEvents' ? <StudioEventsScreen /> : s.name === 'opportunities' ? <OpportunitiesScreen /> : tab.value === 'home' ? <Home /> : tab.value === 'schedule' ? <Schedule /> : tab.value === 'requests' ? <Requests /> : tab.value === 'messages' && config.value?.flags.messages ? <MessagesScreen /> : <Profile />}
      </main>
      <TabBar />
      {flow.value && <Flows />}
      {toast.value && (
        <div class="f-toast" role="status">
          {toast.value}
        </div>
      )}
    </div>
  );
}

/** Phase 7 a11y: after moving to another screen or tab, put keyboard and screen-reader focus on its heading. */
function FocusOnChange({ k }: { k: string }) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const prev = last.current;
    last.current = k;
    if (prev === null || prev === k) return; // not on first paint
    const t = setTimeout(() => {
      const h = document.querySelector<HTMLElement>('.f-main h1');
      if (!h || document.querySelector('.f-sheet')) return;
      if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
      h.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(t);
  }, [k]);
  return null;
}

function Splash() {
  return (
    <div class="f-splash">
      <Logo size={72} />
    </div>
  );
}

function Consent() {
  const st = config.value?.studio;
  return (
    <div class="f-consent">
      <Logo size={48} />
      <h1>Before you start</h1>
      <ul class="f-consent__list">
        <li>
          <Icon name="shield" /> <span>You'll only ever see your own family: names, photos, classes, belts and attendance.</span>
        </li>
        <li>
          <Icon name="check" /> <span>Pauses, class changes, cancellations and card updates are requests. {st?.adminName} confirms each one with you; nothing in your billing changes on its own.</span>
        </li>
        <li>
          <Icon name="question" /> <span>Every message from us is checked by a coach before it's sent.</span>
        </li>
        <li>
          <Icon name="x" /> <span>We never show phone numbers, birthdays or notes, and you can sign out any time.</span>
        </li>
      </ul>
      <button class="f-btn f-btn--primary" onClick={acceptConsent}>
        Sounds good
      </button>
    </div>
  );
}

function Home() {
  const m = me.value!;
  const kids = sortedChildren(m.children);
  const first = m.guardians[0]?.firstName;
  const open = requests.value.filter((r) => r.status === 'new' || r.status === 'in_review');
  return (
    <div class="f-page">
      <header class="f-hello">
        <div>
          <p class="f-hello__sub">{greeting(hstNowMinutes())}</p>
          <h1>Aloha{first ? `, ${first}` : ''}!</h1>
        </div>
        <Logo size={40} />
      </header>
      <ReachLine />
      <WelcomeCard />

      <section class="f-kids" aria-label="Your keiki">
        {kids.length === 0 ? (
          <p class="f-muted f-card">
            No students are linked to your account yet. Ask {config.value?.studio.adminName ?? 'Renee'} or a coach at the studio to connect your keiki.
          </p>
        ) : (
          kids.map((c) => <KidCard key={c.id} child={c} />)
        )}
      </section>

      <ThisWeek />

      {config.value?.flags.requests && (
        <section class="f-section">
          <h2>What do you need?</h2>
          <div class="f-actions">
            <Action icon="makeup" label="Book a make-up" onClick={() => (flow.value = { type: 'makeup' })} />
            <Action icon="absence" label="We'll miss class" onClick={() => (flow.value = { type: 'absence' })} />
            <Action icon="pause" label="Pause" onClick={() => (flow.value = { type: 'pause' })} />
            <Action icon="class_switch" label="Change classes" onClick={() => (flow.value = { type: 'class_switch' })} />
            <Action icon="gi_order" label="Order a gi" onClick={() => (flow.value = { type: 'gi_order' })} />
            <Action icon="card_update" label="Update card" onClick={() => (flow.value = { type: 'card_update' })} />
            <Action icon="trial" label="Bring a friend" onClick={() => (flow.value = { type: 'trial' })} />
            <Action icon="question" label="Message us" onClick={() => (flow.value = { type: 'question' })} />
          </div>
        </section>
      )}

      {config.value?.flags.studioEvents && <NextStudioEvent />}

      {config.value?.flags.requests && open.length > 0 && (
        <section class="f-section">
          <div class="f-section__head">
            <h2>In progress</h2>
            <button class="f-link" onClick={() => (tab.value = 'requests')}>
              See all
            </button>
          </div>
          {open.slice(0, 3).map((r) => (
            <div class="f-req" key={r.id}>
              <span class="f-req__ico">
                <Icon name={r.type} />
              </span>
              <div class="f-req__text">
                <strong>{r.summary}</strong>
              </div>
              <StatusChip status={r.status} />
            </div>
          ))}
        </section>
      )}
      <p class="f-signoff f-signoff--page">{config.value?.studio.signOff}</p>
    </div>
  );
}

function Action({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button class="f-action" onClick={onClick}>
      <span class="f-action__ico">
        <Icon name={icon} size={24} />
      </span>
      <span>{label}</span>
    </button>
  );
}

function KidCard({ child }: { child: Child }) {
  const m = me.value!;
  const t = tenure(child.firstDay, m.today);
  const since = memberSince(child.firstDay, m.today);
  const nxt = nextClass(child.enrollments, m.today, hstNowMinutes());
  return (
    <button class="f-kid" onClick={() => (screen.value = { name: 'child', id: child.id })} aria-label={`${child.firstName} ${child.lastName}`}>
      <div class="f-kid__top">
        <Avatar child={child} size={76} />
        <div class="f-kid__who">
          <h3>
            {child.firstName} {child.lastName}
          </h3>
          {t && (
            <span class="f-tenure" title={since || `Training with us ${t.long}`}>
              {t.short}
            </span>
          )}
          <span class="f-kid__since">{since || 'Welcome to the ohana'}</span>
        </div>
        <Icon name="chevron" class="f-kid__chev" />
      </div>
      <BeltProgress rank={child.rank} />
      <div class="f-kid__foot">
        <span>
          <Icon name="calendar" size={18} /> {nxt ? `${nxt.when} · ${nxt.className}` : 'No class booked'}
        </span>
        <span class="f-kid__count">
          <strong>{child.classes60}</strong> classes / 60 days
        </span>
      </div>
    </button>
  );
}

const KIND_WORD = { makeup: 'make-up', dropin: 'drop-in', trial: 'trial' } as const;

function ChildScreen({ id }: { id: string }) {
  const m = me.value!;
  const [verify, setVerify] = useState(false);
  const [detail, setDetail] = useState<ChildDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    api
      .child(id)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setDetailLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        setDetailError(e instanceof ApiError ? e.message : "Couldn't load attendance history right now.");
        setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, detailAttempt]);
  const c = detail?.child ?? m.children.find((x) => x.id === id);
  if (!c) {
    screen.value = { name: 'tab' };
    return null;
  }
  const t = tenure(c.firstDay, m.today);
  const since = detail?.memberSince ?? memberSince(c.firstDay, m.today);
  const nxt = nextClass(c.enrollments, m.today, hstNowMinutes());
  const sum = attendanceSummary(c.history, m.today);
  const overallRate = detail?.attendanceHistory.scopes.find((s) => s.kind === 'all')?.rate ?? null;
  const displayRate = overallRate && overallRate.possible > 0 ? overallRate.percent : sum.rate;
  const recent = [...c.history].filter((h) => h.date < m.today).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12).reverse();
  const reqOn = !!config.value?.flags.requests;
  return (
    <div class="f-page">
      <button class="f-back" onClick={() => (screen.value = { name: 'tab' })}>
        <Icon name="back" /> Home
      </button>
      <div class="f-profile">
        <Avatar child={c} size={112} />
        <h1>
          {c.firstName} {c.lastName}
        </h1>
        {(since || t) && (
          <div class="f-tenure-big">
            <strong>{since || t!.long}</strong>
            <span>training at Mindful Martial Arts</span>
          </div>
        )}
      </div>
      <section class="f-card">
        <h2>Belt progress</h2>
        <BeltProgress rank={c.rank} />
        <p class="f-fine">Each color step is 4 stripes on the rank bar. Coaches award stripes in class — keep showing up!</p>
      </section>
      <BeltJourney childId={c.id} />
      <section class="f-card">
        <h2>Attendance</h2>
        <div class="f-stats">
          <div>
            <strong>{c.classes60}</strong>
            <span>classes in 60 days</span>
          </div>
          <div>
            <strong>{displayRate == null ? '—' : `${displayRate}%`}</strong>
            <span>of booked classes</span>
          </div>
          <div>
            <strong>
              {c.streak != null ? c.streak : c.history.length ? sum.streak : '—'}
              <Icon name="flame" size={18} class="f-flame" />
            </strong>
            <span>in a row</span>
          </div>
        </div>
        {recent.length > 0 && <div class="f-dots" role="img" aria-label={`Last ${recent.length} classes: ${recent.filter((h) => h.present).length} present, ${recent.filter((h) => !h.present && !h.unmarked).length} missed`}>
          {recent.map((h) => (
            <span key={`${h.date}-${h.classId}`} class={`f-dot ${h.present ? 'is-in' : 'is-out'}`} title={`${prettyDate(h.date)}: ${h.present ? 'present' : h.unmarked ? 'not marked' : 'missed'}${h.kind ? ` (${KIND_WORD[h.kind]})` : ''}`} />
          ))}
        </div>}
      </section>
      <MonthAttendance child={c} today={m.today} />
      <AttendanceHistoryCard
        key={c.id}
        childId={c.id}
        firstName={c.firstName}
        history={detail?.attendanceHistory ?? null}
        loading={detailLoading}
        error={detailError}
        onRetry={() => setDetailAttempt((n) => n + 1)}
        historyLive={!!c.historyLive}
        classes60={c.classes60}
        showEmpty={!!config.value?.flags.attendanceHistory}
      />
      <section class="f-card">
        <h2>Classes</h2>
        {nxt && <p class="f-muted">Next class: {nxt.when} · {nxt.className}</p>}
        {c.enrollments.length === 0 && <p class="f-muted">No regular class yet.</p>}
        {[...c.enrollments]
          .sort((a, b) => 'MonTueWedThuFriSatSun'.indexOf(a.day ?? 'Sun') - 'MonTueWedThuFriSatSun'.indexOf(b.day ?? 'Sun') || timeMinutes(a.time) - timeMinutes(b.time))
          .map((e) => (
            <div class="f-enr" key={e.id}>
              <div>
                <strong>{e.className}</strong>
                {e.pause && <span class="f-pill f-pill--amber">Paused {e.pause.start ? prettyDate(e.pause.start, { weekday: false }) : ''}</span>}
              </div>
              {reqOn && (
                <div class="f-enr__btns">
                  <button class="f-btn f-btn--small" onClick={() => (flow.value = { type: 'class_switch', childId: c.id, enrollmentId: e.id })}>
                    Switch
                  </button>
                </div>
              )}
            </div>
          ))}
        {reqOn && (
          <div class="f-row-btns">
            <button class="f-btn f-btn--soft" onClick={() => (flow.value = { type: 'class_add', childId: c.id })}>
              <Icon name="class_add" size={18} /> Add a class
            </button>
            <button class="f-btn f-btn--soft" onClick={() => (flow.value = { type: 'pause', childId: c.id })}>
              <Icon name="pause" size={18} /> Pause
            </button>
          </div>
        )}
      </section>
      <ChildSchedule childId={c.id} firstName={c.firstName} />
      {config.value?.flags.community && <section class="f-card">
        <h2>Verified record</h2>
        <p class="f-muted">For private or alternative school applications and enrichment programs: a private link to {c.firstName}'s attendance, promotions and awards, verified by the studio.</p>
        <button class="f-btn f-btn--soft" onClick={() => setVerify(true)}>
          <Icon name="shield" size={18} /> Make a verified link
        </button>
      </section>}
      {verify && <VerifySheet child={c} onClose={() => setVerify(false)} />}
      {reqOn && (
        <button class="f-link f-link--quiet" onClick={() => (flow.value = { type: 'cancel_intro', childId: c.id })}>
          Thinking about stopping?
        </button>
      )}
    </div>
  );
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function Schedule() {
  const m = me.value!;
  const reqOn = !!config.value?.flags.requests;
  const mine = new Map<string, string[]>();
  for (const c of m.children) for (const e of c.enrollments) mine.set(e.classId, [...(mine.get(e.classId) ?? []), c.firstName]);
  return (
    <div class="f-page">
      <header class="f-title">
        <h1>Schedule</h1>
        <p class="f-muted">{reqOn ? 'Kihei · tap a class to book a make-up' : 'Kihei · class schedule'}</p>
      </header>
      <StudioCalendar />
      {DAYS.map((d) => {
        const list = classes.value.filter((c) => c.day === d).sort((a, b) => timeMinutes(a.time) - timeMinutes(b.time));
        if (!list.length) return null;
        return (
          <section class="f-day" key={d}>
            <h2>{{ Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' }[d]}</h2>
            {list.map((c) => {
              const inner = (
                <>
                  <span class="f-class__time">{c.time}</span>
                  <span class="f-class__name">
                    <strong>{c.title}</strong>
                    <small>{c.ageGroup}</small>
                  </span>
                  <span class="f-class__side">
                    {mine.has(c.id) ? <span class="f-pill f-pill--blue">{mine.get(c.id)!.join(', ')}</span> : c.spotsOpen === 0 ? <span class="f-pill">Full</span> : c.spotsOpen != null ? <span class="f-pill f-pill--green">{c.spotsOpen} open</span> : null}
                  </span>
                </>
              );
              return reqOn ? (
                <button class={`f-class ${mine.has(c.id) ? 'is-mine' : ''}`} key={c.id} onClick={() => (flow.value = { type: 'makeup', enrollmentId: c.id })}>
                  {inner}
                </button>
              ) : (
                <div class={`f-class ${mine.has(c.id) ? 'is-mine' : ''}`} key={c.id}>
                  {inner}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function Requests() {
  const list = requests.value;
  async function withdraw(id: string) {
    try {
      await api.withdraw(id);
      await refreshRequests();
      showToast('Withdrawn. Mahalo for letting us know.');
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : 'Please try again.');
    }
  }
  return (
    <div class="f-page">
      <header class="f-title">
        <h1>Requests</h1>
        <p class="f-muted">
          {config.value?.studio.adminName} reviews requests {config.value?.studio.replyPromise}.
        </p>
        <ReachLine />
      </header>
      {list.length === 0 && (
        <div class="f-empty">
          <Icon name="sparkle" size={32} />
          <p>No requests yet. Anything you send shows up here with its status.</p>
        </div>
      )}
      {list.map((r) => (
        <div class="f-req f-req--full" key={r.id}>
          <span class="f-req__ico">
            <Icon name={r.type} />
          </span>
          <div class="f-req__text">
            <strong>{r.summary}</strong>
            <small>
              Sent {new Date(r.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Pacific/Honolulu' })}
              {r.risk === 'billing' ? ' · confirmed by the studio' : ''}
            </small>
            {r.reply && <p class="f-reply">{r.reply}</p>}
            {(r.status === 'new' || r.status === 'in_review') && (
              <button class="f-link f-link--small" onClick={() => withdraw(r.id)}>
                Withdraw
              </button>
            )}
          </div>
          <StatusChip status={r.status} />
        </div>
      ))}
    </div>
  );
}

function Profile() {
  const m = me.value!;
  const st = config.value!.studio;
  async function signOut() {
    await api.signOut().catch(() => {});
    resetWelcomeCache();
    authed.value = false;
    me.value = null;
  }
  return (
    <div class="f-page">
      <header class="f-title">
        <h1>Family</h1>
        <p class="f-muted">Signed in with {m.via === 'google' ? 'Google' : m.via === 'password' ? 'email and password' : m.via === 'email' ? 'your email' : 'your phone'}</p>
      </header>
      <ReachCard />
      <BillingCard />
      <CalendarLinkCard />
      <WelcomeGuideCard />
      {config.value?.flags.profileChanges && (
        <section class="f-card">
          <h2>Your details</h2>
          <p class="f-muted">Names, phone and email. Changes go to {st.adminName} to approve first.</p>
          <button class="f-row" onClick={() => (flow.value = { type: 'profile_change' })}>
            <span>Ask for a change to a name, phone or email</span>
            <Icon name="chevron" />
          </button>
        </section>
      )}
      {config.value?.flags.requests && (
        <section class="f-card">
          <h2>Contact preferences</h2>
          <p class="f-muted">Class updates always come through. Choose the extras:</p>
          <button class="f-row" onClick={() => (flow.value = { type: 'contact_prefs' })}>
            {home.value?.reach.channel === 'email' ? (
              <span>Studio news & offers by email: choose</span>
            ) : (
              <span>
                Studio news & offers by text: <strong>{m.contactPrefs.smsPromos ? 'On' : 'Off'}</strong>
                <br />
                Surveys & member support by text: <strong>{m.contactPrefs.smsSurveys ? 'On' : 'Off'}</strong>
              </span>
            )}
            <Icon name="chevron" />
          </button>
        </section>
      )}
      {(config.value?.flags.studioEvents || config.value?.flags.opportunities) && <section class="f-card">
        <h2>Studio life</h2>
        <p class="f-muted">Events at the studio and handpicked opportunities for keiki.</p>
        {config.value?.flags.studioEvents && <button class="f-row" onClick={() => (screen.value = { name: 'studioEvents' })}>
          <span>Studio events and RSVPs</span>
          <Icon name="chevron" />
        </button>}
        {config.value?.flags.opportunities && <button class="f-row" onClick={() => (screen.value = { name: 'opportunities' })}>
          <span>Opportunities: alternative schools, programs and local businesses</span>
          <Icon name="chevron" />
        </button>}
      </section>}
      {config.value?.flags.kids && <section class="f-card">
        <h2>Mindful Families</h2>
        <p class="f-muted">Kid accounts for chatting with approved mat friends, plus island family events.</p>
        <button class="f-row" onClick={() => (screen.value = { name: 'kids' })}>
          <span>Kid accounts & chats</span>
          <Icon name="chevron" />
        </button>
        <button class="f-row" onClick={() => (screen.value = { name: 'events' })}>
          <span>Island families events</span>
          <Icon name="chevron" />
        </button>
      </section>}
      {config.value?.flags.community && <section class="f-card">
        <h2>Community</h2>
        <p class="f-muted">Help new families see a friendly face. Nothing is shared unless you choose.</p>
        <button class="f-row" onClick={() => (screen.value = { name: 'sharing' })}>
          <span>Who trains here: what we share</span>
          <Icon name="chevron" />
        </button>
      </section>}
      {config.value?.flags.requests && (
        <>
          <section class="f-card">
            {/* v1.14.118: with the read-only summary card on, this card is only the change requests (one heading per topic). */}
            <h2>{config.value?.flags.showBilling ? 'Billing changes' : 'Membership & billing'}</h2>
            <p class="f-muted">Billing lives in Spark Membership. Changes go to {st.adminName}, who confirms with you first.</p>
            <button class="f-row" onClick={() => (flow.value = { type: 'card_update' })}>
              <span>Update the card on file</span>
              <Icon name="chevron" />
            </button>
            <button class="f-row" onClick={() => (flow.value = { type: 'pause' })}>
              <span>Pause a membership</span>
              <Icon name="chevron" />
            </button>
            <button class="f-row" onClick={() => (flow.value = { type: 'cancel_intro' })}>
              <span>Stop a membership</span>
              <Icon name="chevron" />
            </button>
          </section>
          <section class="f-card">
            <h2>Studio</h2>
            <p class="f-muted">
              {st.adminName} is in the office on {st.officeDay}s. Messages from us are checked by a coach before they're sent.
            </p>
            <button class="f-row" onClick={() => (flow.value = { type: 'question' })}>
              <span>Send us a message</span>
              <Icon name="chevron" />
            </button>
          </section>
        </>
      )}
      <button class="f-btn f-btn--ghost" onClick={signOut}>
        Sign out
      </button>
      <p class="f-signoff f-signoff--page">{st.signOff}</p>
    </div>
  );
}

function TabBar() {
  const items: { id: Tab; icon: string; label: string }[] = [
    { id: 'home', icon: 'home', label: 'Home' },
    { id: 'schedule', icon: 'calendar', label: 'Schedule' },
    ...(config.value?.flags.requests ? [{ id: 'requests' as Tab, icon: 'list', label: 'Requests' }] : []),
    ...(config.value?.flags.messages ? [{ id: 'messages' as Tab, icon: 'question', label: 'Messages' }] : []), // v1.14.117
    { id: 'profile', icon: 'user', label: 'Family' },
  ];
  const openCount = requests.value.filter((r) => r.status === 'new' || r.status === 'in_review').length;
  return (
    <nav class="f-tabs" aria-label="Main">
      {items.map((i) => (
        <button
          key={i.id}
          class={`f-tab ${tab.value === i.id && screen.value.name === 'tab' ? 'is-on' : ''}`}
          aria-current={tab.value === i.id ? 'page' : undefined}
          onClick={() => {
            tab.value = i.id;
            screen.value = { name: 'tab' };
            window.scrollTo(0, 0);
          }}
        >
          <Icon name={i.icon} />
          <span>{i.label}</span>
          {i.id === 'requests' && openCount > 0 && <em class="f-badge">{openCount}<span class="s-sr"> open</span></em>}
        </button>
      ))}
    </nav>
  );
}
