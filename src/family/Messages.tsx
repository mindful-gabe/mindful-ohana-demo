// Mindful Ohana (v1.14.117, FAMILY_FLAG_MESSAGES: TEST on, LIVE off): Messages with the studio, IN THE APP ONLY. A family writes a
// message; the studio drafts a reply, a coach reviews it and posts it here. Nothing is texted or emailed either way.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, type FamilyMessage } from './api';
import { config } from './store';

const HST_MS = -10 * 3600_000;
const hstDayKey = (iso: string) => new Date(Date.parse(iso) + HST_MS).toISOString().slice(0, 10);
const hstTodayKey = () => new Date(Date.now() + HST_MS).toISOString().slice(0, 10);
const hstYesterdayKey = () => new Date(Date.now() + HST_MS - 86_400_000).toISOString().slice(0, 10);

const dayHeading = (dayKey: string) => {
  if (dayKey === hstTodayKey()) return 'Today';
  if (dayKey === hstYesterdayKey()) return 'Yesterday';
  return new Date(`${dayKey}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
};
const timeOnly = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' });
const dateAndTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' });

const MAX_LEN = 1000;

export function MessagesScreen() {
  const on = !!config.value?.flags.messages;
  const [list, setList] = useState<FamilyMessage[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const load = useCallback((isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    api
      .messages()
      .then((d) => {
        if (!aliveRef.current) return;
        setList(d.messages);
        setLoading(false);
        setRefreshing(false);
      })
      .catch((e) => {
        if (!aliveRef.current) return;
        setError(e instanceof ApiError ? e.message : "Messages didn't load. Check your connection and try again.");
        setLoading(false);
        setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    if (!on) {
      setList(null);
      setError(null);
      setLoading(false);
      return () => {
        aliveRef.current = false;
      };
    }
    load(false);
    return () => {
      aliveRef.current = false;
    };
  }, [on, load]);

  if (!on) return null;

  const admin = config.value?.studio.adminName ?? 'Renee';
  const studioName = config.value?.studio.name ?? 'Studio';
  const trimmed = text.trim();
  const waitingCount = list ? list.filter((m) => !m.reply).length : 0;

  // Group turns by HST day for a clear chronological thread view.
  const groups: { day: string; items: FamilyMessage[] }[] = [];
  if (list) {
    for (const m of list) {
      const day = hstDayKey(m.at);
      if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
      groups[groups.length - 1].items.push(m);
    }
  }

  async function send() {
    if (trimmed.length < 2 || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const out = await api.sendMessage(trimmed);
      setList((prev) => [...(prev ?? []), out.message]);
      setText('');
      setNote(`Sent to the studio. ${admin} or a coach replies here.`);
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "That didn't send. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="f-page f-msgs" data-testid="family-messages">
      <header class="f-title f-msgs__head">
        <div>
          <h1>Messages</h1>
          <p class="f-muted">Write to the studio. Replies show up here (not by text or email).</p>
        </div>
        {list && (
          <button
            type="button"
            class="f-btn f-btn--soft f-btn--small"
            data-testid="messages-refresh"
            disabled={refreshing || loading}
            onClick={() => load(true)}
          >
            {refreshing ? 'Checking…' : 'Refresh'}
          </button>
        )}
      </header>

      {loading && !list && (
        <div class="f-card" role="status" data-testid="messages-loading">
          <p class="f-fine">Loading messages…</p>
        </div>
      )}

      {error && (
        <div class="f-card f-msgs__error" role="alert" data-testid="messages-error">
          <p class="f-muted">{error}</p>
          <button type="button" class="f-btn f-btn--soft f-btn--small" data-testid="messages-retry" onClick={() => load(false)}>
            Try again
          </button>
        </div>
      )}

      {!loading && !error && list && list.length === 0 && (
        <div class="f-empty" data-testid="messages-empty">
          <p>
            No messages yet. Ask anything about classes, belts or your membership. Replies from {admin} or a coach appear right here.
          </p>
        </div>
      )}

      {list && list.length > 0 && (
        <section class="f-msgs__wrap" aria-label="Conversation with the studio" data-testid="messages-thread">
          <div class="f-msgs__summary">
            <span class="f-fine">
              {list.length} message{list.length === 1 ? '' : 's'} ·{' '}
              {waitingCount > 0 ? `${waitingCount} waiting for a reply` : 'All messages answered'}
            </span>
          </div>
          {groups.map((g) => (
            <div class="f-msgs__day" key={g.day} data-testid="messages-day-group">
              <div class="f-msgs__day-label" aria-label={dayHeading(g.day)}>
                <span>{dayHeading(g.day)}</span>
              </div>
              <ol class="f-msgs__thread" aria-label={`Messages from ${dayHeading(g.day)}`}>
                {g.items.map((m) => {
                  const replySameDay = m.reply && hstDayKey(m.reply.at) === g.day;
                  return (
                    <li key={m.id} class="f-msgs__turn" data-testid="message-turn">
                      <div class="f-msgs__bubble f-msgs__bubble--me">
                        <p>{m.text}</p>
                        <small>You · {timeOnly(m.at)}</small>
                      </div>
                      {m.reply ? (
                        <div class="f-msgs__bubble f-msgs__bubble--studio" data-testid="message-reply">
                          <span class="f-msgs__sender">
                            {studioName}
                            {m.reply.reviewedBy ? ` · Coach ${m.reply.reviewedBy}` : ''}
                          </span>
                          <p>{m.reply.text}</p>
                          <small>Studio · {replySameDay ? timeOnly(m.reply.at) : dateAndTime(m.reply.at)}</small>
                        </div>
                      ) : (
                        <small class="f-msgs__waiting" data-testid="message-waiting">
                          Waiting for a reply
                        </small>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </section>
      )}

      <form
        class="f-card f-msgs__compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label class="f-field">
          <span>New message</span>
          <textarea
            rows={3}
            maxLength={MAX_LEN}
            value={text}
            onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
            placeholder="Type your message"
          />
        </label>
        {trimmed.length === 1 && <p class="f-fine">Write at least 2 characters.</p>}
        {text.length >= 800 && (
          <p class="f-fine" data-testid="message-char-count">
            {MAX_LEN - text.length} characters left
          </p>
        )}
        <button class="f-btn f-btn--primary" type="submit" disabled={busy || trimmed.length < 2} data-testid="message-send">
          {busy ? 'Sending…' : 'Send to the studio'}
        </button>
        {note && (
          <p class="f-fine" role="status" data-testid="message-status">
            {note}
          </p>
        )}
        <p class="f-fine">For anything urgent today, call or text the studio.</p>
      </form>
    </div>
  );
}
