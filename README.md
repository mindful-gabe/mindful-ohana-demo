# Mindful Ohana demo: a martial arts studio app built by a team of AI agents

This is a **sanitized public snapshot** of the software that runs [Mindful Martial Arts](https://www.mindfulmartialarts.org), a family martial arts academy on Maui, Hawaii. The owner, Coach Gabe, is a coach, not a developer. A team of AI coding agents wrote this code, and he approved what reached families.

The production repository is **private**. This repo has a fresh git history, and every person, phone number, email, Airtable ID, URL and key in it is fictional or a placeholder. It runs fully offline in demo mode.

## Screenshots (demo mode, fake data)

Captured from this repo running locally in demo mode. Every name, number and figure is fictional.

![iPad attendance app in Coach Mode: class tabs, attendance cards with belts and attendance percentages](docs/screenshots/01-ipad-roster.png)

*iPad attendance app (Coach Mode): today's class roster with belts, tenure and attendance rates.*

![Admin class availability: capacity, enrolled, spots left and per-student attendance](docs/screenshots/02-admin-classes.png)

*Admin, Classes: capacity, enrollment and 60-day attendance for each class.*

![Admin billing overview: active memberships, enrolled students and recorded monthly rates](docs/screenshots/03-admin-billing-overview.png)

*Admin, Billing overview: active memberships against enrolled students (demo figures).*

![Mindful Ohana family home on a phone: two children with belt progress and the week's classes](docs/screenshots/04-family-home-phone.png)

*Mindful Ohana family app on a phone: a fictional family's children, belts and upcoming classes.*

![Mindful Ohana belt progress and promotion journey for one child](docs/screenshots/05-family-belt-journey-phone.png)

*Mindful Ohana: one child's belt progress and promotion journey.*

![Mindful Ohana on a phone: family home next to a child's belt progress, side by side](docs/screenshots/06-family-phone-pair.png)

*Mindful Ohana on a phone, side by side: family home and belt progress (fictional family).*

## What is in here

| App | What it does | Entry |
|---|---|---|
| **iPad attendance app** | A full-screen Safari PWA on the studio iPad. Coaches sign in with a personal passcode, take Present/Absent for each class, see belts, stripes, tenure and notes, clock in and out, and log walk-ins, trials and make-ups. It works offline with a durable sync queue. | `index.html`, `src/ui`, `src/state`, `src/sync` |
| **Admin** | Office tools inside the coach app: class board, enrollments by day, student, guardian and family directories, attendance reports and trends, billing gaps, trials and waitlist, birthdays, group texts (drafts), feature flags, and a two-pane Work Items / Office Inbox. | `src/admin`, `netlify/admin`, `netlify/functions/admin-app.ts` |
| **Mindful Ohana** (family app) | A separate guardian app. Families sign in against the roster and see a family home, attendance history, belt journey, class schedule, studio calendar (`.ics` export) and requests to the office. Kid accounts, screened kid messages and coach photo sharing are built but switched off. | `family.html`, `src/family`, `server/family` |
| **Contractor screens** | Coaches' own hours, pay history, paperwork and time off. | `server/contractor*.mjs`, `src/ui/Contractor*.tsx` |

## Mindful Ohana: the "never" rules

Most kids' apps are built to hold attention. Ohana is built around what a child learns on the mat, and it is meant to be put down. The product spec makes these anti-engagement rules "product law": no bot, contractor, future owner or monetization idea can change them without Gabe's written sign-off.

1. **No feed.** No route returns content from more than one wall, except the studio's own posts on the member's page.
2. **No ranking.** Every list is reverse-chronological. No scoring, "top", "trending" or personalization.
3. **No popularity metrics.** No like, reaction, view, follower or connection counts for anyone but the item's own household, and the spec says owners see kinds, not numbers. No "seen by", read receipts, typing indicators or online status.
4. **No infinite scroll, autoplay or pull-to-refresh novelty.** Fixed page sizes with buttons, and videos play only on tap.
5. **No usage streaks, usage badges or points for time or activity.** Badges come only from real training (belts, Student of the Month). The one exception to read carefully: families can see how many classes in a row a child *attended* in person. That is training progress, not app usage, and the spec's test ("no streak fields in the schema") is part of the unbuilt social phase.
6. **Notification caps.** At most one approval digest a day and one weekly digest. No push. Kids get nothing outside the app.
7. **No suggestions.** No "people you may know", recommended posts or content from outside your connections.
8. **No ads, data sales, third-party trackers or analytics SDKs.**
9. **No engagement KPIs.** The app never measures time-on-app, daily actives or session length. It counts only safety metrics.
10. **Monetization limits.** If it is ever paid, it is a flat part of membership. Never per-engagement, never ads, never paid visibility.
11. **Kind by design.** No public comparison of kids, no appearance reactions, no filters.
12. **Quiet by default.** Kid quiet hours are on by default, and walls end with "That's everything."

Who can join is also limited: only current studio families, matched against the roster, can sign in, and nothing is public. Kid accounts start only after a guardian's consent is checked in person. A kid friendship needs both kids' guardians to approve and the other kid to say yes. A server-side screen (`server/family/kidsFilter.mjs`) holds kid messages that contain contact details or worrying phrases for staff review, and guardians can read every conversation. AI never writes posts or chats with kids.

The (private) spec pairs each rule with an automated test, to be written before any social feature is switched on. The social features (walls, connections, comments) are **not built yet**, so those guardrail tests are not in this snapshot. Note that `npm run dev:family` switches on the community, board and kids modules so reviewers can see them; they are off in production. What is built and tested today: roster sign-in, the family home, attendance history, the belt journey, the calendar, requests, and the off-by-default kid accounts and message screen.

## How AI agents built it

- **Builders:** Claude Code, OpenAI Codex, Google Antigravity (with Gemini design reviews) and Grok Dev Bot wrote the code, usually on separate branches with tests.
- **Supervisor:** a Grok Bot "dev supervisor" agent scoped each task, assigned builders, ran code reviews and click-throughs, and handled releases. It does not write app code itself.
- **Grade gate:** a reviewer that did not build a change grades it before release, and B+ is the bar for TEST. A separate data bot approves any change to live Airtable data, and Gabe approves anything families see. New features ship behind flags and run on a TEST site with a TEST Airtable base first.
- **Scale (verified from the private repo's history):** **742 commits** on `main` between **Nov 16 and Dec 4, 2026** (921 across all branches), and **11 LIVE releases** named `LIVE v1.x` in commit subjects in that window (v1.8.6 on Nov 18 through v1.14.152 on Dec 4). The production pre-push hook ran about 3,800 tests. This snapshot keeps **3,766 passing tests** across 422 files.

The code reads like what it is: fast, incremental, agent-written software for a real business. Version-stamped comments (`v1.14.x`, `t292`) mark the iteration that added a behavior.

## Architecture

```
src/
  api/contract.ts        Typed proxy contract (routes and DTOs). The UI never sees Airtable.
  api/mock/              In-browser mock adapter + fictional fixtures (the demo mode)
  api/impl*.ts           Build-time adapter choice: mock (default) or HTTP to the server
  domain/                Pure logic: belts/stripes, attendance rates, absence rules, enrollments, retention,
                         promotions eligibility, roles and permissions (heavily unit-tested)
  state/ sync/ platform/ Signals state, offline queue + ledger, IndexedDB, update guard, old-Safari compat
  ui/  admin/            Preact screens for the iPad app and Admin
  family/                Mindful Ohana guardian/kid app (separate Vite entry, family.html)
  config/gyms/           Studio config as data (belt system, PIN policy, time clock, branding).
                         "sample-dojo" is a second, fictional studio that proves the multi-studio config.
server/                  Shared server logic (Node ESM): Airtable mapping, enrollment rules, office inbox,
                         coach clock, payroll, promotions, family API, kid message screen
  studios/*.airtable.mjs Per-studio map from logical field names to Airtable IDs (fictional IDs here)
netlify/functions/       Netlify Functions: /api (iPad + Admin), /family-api, nightly jobs
airtable/                Airtable automation scripts (rolling attendance generation, SMS send) + their core logic
tests/                   Vitest unit, server and UI tests; Playwright interaction tests against a fake Airtable
```

**Data flow in production:** the iPad and the family app call Netlify Functions. The functions hold the Airtable token server-side and map logical fields to the studio's Airtable schema. Nothing in the browser holds a credential, and `scripts/check-no-secrets.mjs` fails the build if one appears. **In demo mode** the same contract is served by the in-browser mock adapter, so no network calls happen at all.

Stack: Preact + `@preact/signals`, Vite 7, TypeScript, Vitest + happy-dom, Playwright, Netlify Functions, Airtable as the system of record.

## Run it locally (demo mode, fake data, no network)

You need Node.js 20.19 or newer.

```bash
npm ci
npm run dev            # iPad attendance app + Admin at http://localhost:5173/
```

- Pick a coach (for example **Gabe**) and enter the demo passcode **`1111`**. Tap **Continue without clocking in** if the clock-in screen shows. Make the window about 1366 × 1024 for an iPad-like layout.
- The roster opens in **Student Mode**. Tap **Student Mode**, pick **Gabe** again and enter `1111` to switch to **Coach Mode**. Then open the **☰ Coach tools** menu: **Admin** for the Admin screens, **Admin settings** for the office view (Admin PIN is also `1111`), or **My hours** for the contractor screens.
- Fictional second studio: `VITE_STUDIO=sample-dojo npm run dev`.

Mindful Ohana (the family app) runs with a small local server and fixture families:

```bash
npm run build && npm run dev:family   # http://127.0.0.1:5199/family
```

Choose **Text me a code**, enter the fictional number `808-555-0142`, and use the demo code `246810`. A short first-visit welcome follows (tap **Sounds good**, **Yes, that's us**, **Next**, then **Maybe later** for kid accounts) before the family home. The demo server rate-limits code requests like production does, so if you sign in many times and get "too many requests", restart `npm run dev:family`.

Other commands:

```bash
npm test                 # Vitest (about 3,767 tests)
npm run typecheck
npm run build && npm run preview   # production-style build of the demo, http://localhost:4173/
npx playwright install chromium   # once, for the Playwright suite
npm run test:interaction           # Playwright suite (3 device sizes) against a loopback fake Airtable (see note below)
```

> **Note on the Playwright suite.** `npm test` (Vitest, about 3,767 tests) is the maintained gate and passes. The Playwright interaction suite in `tests/interaction/` runs against a fake Airtable on loopback and is kept for reference, but in this snapshot it trails the current UI: a number of scenarios still expect older screens and fail. It never calls a real service.


Copy `.env.example` to `.env.local` only to change demo settings. Every value in it is a placeholder.

## What was removed for this snapshot

A few source comments still cite internal specs and spec section numbers (for example "SPEC §15"). Those documents are private and are not in this repo; ignore the references.

- All real student, guardian, staff and contractor data. Fixtures use fictional names, `555-01xx` phone numbers and `example.com` emails.
- Real Airtable base, table, field and view IDs (replaced with `…Demo…` placeholders of the same shape), webhook URLs, deploy configuration and keys.
- Internal specs, handoff notes, release logs, screenshots, backups and one-off release scripts.
- The production git history.

No license is granted. This code is shared for review only.
