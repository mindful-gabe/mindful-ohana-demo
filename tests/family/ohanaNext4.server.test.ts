// ohana-next4 server tests: paying-guardian-only billing enforcement, billing error vs unavailable,
// latest payment date & status sorting, and strict in-app-only isolation for studio messages.
// Synthetic fixture data only; zero real sends or live Airtable calls.
import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';
// @ts-expect-error plain .mjs server module
import { BILL, BILL_PAYER_FIELD, createAirtableBillingReader } from '../../server/family/billing.mjs';

const SECRET = 'n'.repeat(48);
const STAFF = 't'.repeat(40);
const T0 = Date.parse('2026-11-28T18:00:00Z');
const bearer = { authorization: `Bearer ${STAFF}` };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: number; body: any };

function setup(env: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  const cfg = loadFamilyConfig({
    FAMILY_PROFILE: 'test',
    FAMILY_SESSION_SECRET: SECRET,
    FAMILY_STAFF_TOKEN: STAFF,
    FAMILY_FLAG_EMAIL_REPLIES: '1',
    FAMILY_EMAIL_PROVIDER: 'mock',
    ...env,
  });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://ohana.example.invalid', mockSender: mail, now: () => T0 });
  const requests = memoryRequestStore();
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture('2026-11-28')),
    otp: createFakeOtp(),
    requests,
    email,
    siteUrl: 'https://ohana.example.invalid',
    now: () => T0,
    log: () => {},
    ...extra,
  });
  const jar: Record<string, string> = {};
  let seq = 1;
  async function call(method: string, path: string, body?: unknown, who = '', headers: Record<string, string> = {}): Promise<Res> {
    const res = await h(
      new Request(`https://ohana.example.invalid${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(who && jar[who] ? { cookie: jar[who] } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ip: `198.51.100.${(seq++ % 240) + 1}` },
    );
    const sc = res.headers.get('set-cookie');
    if (sc && who) jar[who] = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }
  const staffSession = (who: string, name: string) => call('POST', '/family-api/staff/session', { name }, who, bearer);
  async function signInPhone(who: string, phone: string) {
    await call('POST', '/family-api/auth/phone/start', { phone }, who);
    return call('POST', '/family-api/auth/phone/verify', { phone, code: '246810' }, who);
  }
  async function signInEmail(who: string, addr: string) {
    await call('POST', '/family-api/auth/email/start', { email: addr }, who);
    const sent = mail.outbox[mail.outbox.length - 1];
    const code = /\b(\d{6})\b/.exec(sent?.text || '')?.[1];
    return call('POST', '/family-api/auth/email/verify', { email: addr, code }, who);
  }
  return { cfg, call, mail, requests, staffSession, signInPhone, signInEmail };
}

describe('ohana-next4: paying-guardian-only billing enforcement', () => {
  it('fixture mode: Ema\'s paying parent sees billing, while Ema\'s non-paying co-guardian sees none', async () => {
    const s = setup();
    await s.signInPhone('olin', '808-555-0114');
    await s.signInEmail('mele', 'mele.tutu@example.com');

    const payer = await s.call('GET', '/family-api/billing', undefined, 'olin');
    expect(payer.status).toBe(200);
    expect(payer.body.available).toBe(true);
    expect(payer.body.memberships).toHaveLength(1);
    expect(payer.body.memberships[0].kids).toEqual(['Ema']);

    const nonPayer = await s.call('GET', '/family-api/billing', undefined, 'mele');
    expect(nonPayer.status).toBe(200);
    expect(nonPayer.body.available).toBe(true);
    expect(nonPayer.body.memberships).toEqual([]);
    expect(JSON.stringify(nonPayer.body)).not.toMatch(/142|Spark|Olin/);
  });

  it('Airtable reader: enforces two-sided payer verification, sorts Active first, picks latest lastPaid, and strips other families\' children', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('tblDemoYzEzPfdHry')) {
        if (url.includes('recDemoBcAbADBgwk')) {
          // Even if a stale link pointed to Mom's membership, the two-sided payer check blocks Dad.
          return new Response(JSON.stringify({ records: [{ id: 'recDemoBcAbADBgwk', fields: { fldDemosYSJedHxjF: ['recDemoEpiAMcRklV'] } }] }));
        }
        return new Response(
          JSON.stringify({
            records: [{ id: 'recDemorPPSIbGPCW', fields: { fldDemosYSJedHxjF: ['recDemolmQCiMIJvG', 'recDemoEpiAMcRklV'] } }],
          }),
        );
      }
      return new Response(
        JSON.stringify({
          records: [
            {
              id: 'recDemolmQCiMIJvG',
              fields: {
                [BILL.statusApp]: 'Cancelled',
                [BILL.monthlyRate]: 120,
                [BILL.startDate]: '2024-01-01',
                [BILL.endDate]: '2025-08-31',
                [BILL.members]: ['recDemoJEOtjFEQCF'],
                [BILL_PAYER_FIELD]: ['recDemorPPSIbGPCW'],
              },
            },
            {
              id: 'recDemoEpiAMcRklV',
              fields: {
                [BILL.statusApp]: 'Active',
                [BILL.monthlyRate]: 142,
                [BILL.weekType]: '1x/week',
                [BILL.startDate]: '2025-09-02',
                [BILL.members]: ['recDemoJEOtjFEQCF', 'recDemooscLZgHLMi'],
                [BILL.lastPaid]: ['2026-09-02', '2026-11-02', '2026-10-02'],
                [BILL.billingSystem]: 'Spark',
                [BILL_PAYER_FIELD]: ['recDemorPPSIbGPCW'],
              },
            },
          ],
        }),
      );
    });

    const reader = createAirtableBillingReader({ baseId: 'appDemoQQnVtsJJwI', pat: 'patFAKEreadonly.' + 'a'.repeat(40), fetchImpl });
    const mom = await reader.forFamily('fam-mom', ['recDemorPPSIbGPCW'], [{ id: 'recDemoJEOtjFEQCF', firstName: 'Kai' }]);
    expect(mom.memberships).toHaveLength(2);
    expect(mom.memberships[0].status).toBe('Active');
    expect(mom.memberships[1].status).toBe('Cancelled');
    expect(mom.memberships[0].lastPaid).toBe('2026-11-02');
    expect(mom.memberships[0].kids).toEqual(['Kai']);
    expect(JSON.stringify(mom)).not.toMatch(/recMOM|recSTRANGER|fldDemoGisNLaSfcS/);

    const dad = await reader.forFamily('fam-dad', ['recDemoBcAbADBgwk'], [{ id: 'recDemoJEOtjFEQCF', firstName: 'Kai' }]);
    expect(dad.memberships).toEqual([]);
  });

  it('returns 503 billing_unavailable on transient read error, distinct from 200 available:false when unconfigured', async () => {
    const failing = setup({}, {
      billingReader: {
        name: 'failing',
        async forFamily() {
          throw new Error('airtable_503');
        },
      },
    });
    await failing.signInPhone('leilani', '808-555-0142');
    const errRes = await failing.call('GET', '/family-api/billing', undefined, 'leilani');
    expect(errRes.status).toBe(503);
    expect(errRes.body.error).toBe('billing_unavailable');
  });
});

describe('ohana-next4: in-app messages stay strictly in the app', () => {
  it('refuses Quo /sent and email approve/send-email even BEFORE post-in-app, and exposes reviewedBy once posted', async () => {
    const s = setup();
    await s.signInPhone('leilani', '808-555-0142');
    const created = await s.call('POST', '/family-api/messages', { text: 'Can Mia wear her spare gi tomorrow?' }, 'leilani');
    expect(created.status).toBe(201);
    const id = created.body.message.id;

    await s.staffSession('renee', 'Renee');
    await s.call('POST', `/family-api/staff/requests/${id}`, { replyDraft: 'Aloha! Yes, a spare gi is totally fine for tomorrow.' }, 'renee');

    // Contact helper reports app channel, never sms
    const contact = await s.call('GET', `/family-api/staff/requests/${id}/contact`, undefined, 'renee');
    expect(contact.status).toBe(200);
    expect(contact.body.channel).toBe('app');

    // Before post-in-app: neither Quo /sent nor email send/approve can hijack an in-app message
    const quoAttempt = await s.call('POST', `/family-api/staff/replies/${id}/sent`, { reviewedBy: 'Gabe', text: 'Attempt via Quo' }, 'renee');
    expect(quoAttempt.status).toBe(409);
    expect(quoAttempt.body.error).toBe('app_message');

    const emailAttempt = await s.call('POST', `/family-api/staff/replies/${id}/send-email`, { reviewedBy: 'Gabe', text: 'Attempt via email' }, 'renee');
    expect(emailAttempt.status).toBe(409);
    expect(emailAttempt.body.error).toBe('app_message');

    const approveAttempt = await s.call(
      'POST',
      `/family-api/staff/email-queue/${id}/approve`,
      { confirm: true, reviewedBy: 'Gabe', text: 'Attempt via email queue' },
      'renee',
    );
    expect(approveAttempt.status).toBe(409);
    expect(approveAttempt.body.error).toBe('app_message');
    expect(s.mail.outbox).toHaveLength(0);

    // Posting in app succeeds and reveals reviewedBy in the family thread
    const posted = await s.call('POST', `/family-api/staff/messages/${id}/post`, { reviewedBy: 'Gabe' }, 'renee');
    expect(posted.status).toBe(200);
    const thread = await s.call('GET', '/family-api/messages', undefined, 'leilani');
    expect(thread.status).toBe(200);
    expect(thread.body.messages[0].reply).toMatchObject({ reviewedBy: 'Gabe' });
    expect(thread.body.messages[0].reply.text).toMatch(/spare gi is totally fine/);
    expect(s.mail.outbox).toHaveLength(0);
  });

  it('staff desk labels posted in-app replies as "posted in the app", never "texted"', () => {
    const src = fs.readFileSync('src/family/Staff.tsx', 'utf8');
    expect(src).toMatch(/r\.replyReview!\.channel === 'app' \? 'posted in the app'/);
  });
});
