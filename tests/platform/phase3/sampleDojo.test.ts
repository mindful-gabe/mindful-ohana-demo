/** @vitest-environment happy-dom */
// Platform phase 3: a second (fictional) studio, Sample Dojo, is data only. Mock/TEST builds select it with
// VITE_STUDIO=sample-dojo; its texts, sign-offs, time zone, ranks and branding all come from its config file.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { GYMS, mergeGym } from '../../../src/config/gymConfig';
import { STUDIO_EXTRAS, studioFor, validateStudio } from '../../../src/config/studio';
import { themeVars } from '../../../src/platform/theme';
import { relabelForStudio } from '../../../src/api/mock/fixtures';
// @ts-expect-error plain .mjs server module
import { STUDIO_VOICES, studioVoice } from '../../../server/voice.mjs';
// @ts-expect-error plain .mjs server module
import { signReviewedText } from '../../../server/reviewers.mjs';
// @ts-expect-error plain .mjs server module
import { aiSystemPrompt, hashPin, loadSecureConfig } from '../../../server/secure.mjs';

const dojo = () => studioFor('sample-dojo');

describe('Sample Dojo config', () => {
  it('validates and differs from MiMA where a studio should', () => {
    const s = dojo();
    expect(validateStudio(s)).toEqual([]);
    expect(s.name).toBe('Sample Dojo');
    expect(s.timezone).toBe('America/Denver');
    expect(s.voice.greeting).toBe('Hi');
    expect(s.voice.teamSignOff).toBe('- Sample Dojo team');
    expect(s.ranks.belts.map((b) => b.label)).toEqual(['White', 'Yellow', 'Orange', 'Green', 'Blue', 'Purple', 'Brown', 'Black']);
    expect(GYMS.mima.beltSystem.belts.length).toBe(17);
    expect(s.gym.pinPolicy).toEqual(GYMS.mima.pinPolicy); // inherited ("extends": "mima")
    expect(s.gym.timeTracking.timeClockStaff.map((x) => x.label)).toEqual(['Sensei Riley', 'Sensei Jordan', 'Casey']);
    expect(JSON.stringify(STUDIO_EXTRAS['sample-dojo'])).not.toMatch(/\b(app|tbl|fld)[A-Za-z0-9]{14}\b/);
  });

  it('mergeGym: objects merge, arrays and values replace, notes are dropped; MiMA is never changed', () => {
    const before = JSON.stringify(GYMS.mima);
    const m = mergeGym({ a: { b: 1, c: [1, 2] }, d: 'x' }, { _about: 'note', extends: 'mima', a: { c: [3] }, d: 'y' });
    expect(m).toEqual({ a: { b: 1, c: [3] }, d: 'y' });
    expect(JSON.stringify(GYMS.mima)).toBe(before);
  });

  it('theme: MiMA sets no CSS variables (its look is the stylesheet); Sample Dojo overrides its colors', () => {
    expect(themeVars(studioFor('mima'))).toEqual({});
    expect(themeVars(dojo())).toMatchObject({ '--brand-blue': '#B3261E', '--bg': '#FBF1EE' });
  });

  it('mock data is relabelled for Sample Dojo (staff, classes, ranks) and untouched for MiMA', () => {
    const state = { s: { fullName: 'Coach Gabe', firstName: 'Gabe', rank: 'Gray-White Belt, 3 Red Stripes' }, c: { label: '3:10 Mini Ninjas' } };
    expect(relabelForStudio(state, 'mima')).toBe(state);
    expect(relabelForStudio(state, 'sample-dojo')).toEqual({ s: { fullName: 'Coach Riley Sample', firstName: 'Riley', rank: 'Yellow Belt, 3 White Stripes' }, c: { label: '3:10 Little Dragons' } });
  });
});

describe('Sample Dojo texts (VITE_STUDIO=sample-dojo)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('every family text uses the Sample Dojo voice, never MiMA words', async () => {
    vi.stubEnv('VITE_STUDIO', 'sample-dojo');
    vi.resetModules();
    const { studio } = await import('../../../src/config/studio');
    expect(studio.id).toBe('sample-dojo');
    const { templateFor } = await import('../../../src/state/messages');
    const { whyPresentDraftText } = await import('../../../src/domain/whyPresent');
    const { absenceText } = await import('../../../src/domain/absenceTexts');
    const { draftFor } = await import('../../../src/domain/pipeline');
    const { checkinDraft } = await import('../../../src/domain/retention');
    const { replyDraft, REQUEST_TYPES } = await import('../../../src/domain/requests');
    const { checkInDraftText } = await import('../../../src/domain/checkInAndInvite');
    const { trialOutcomeText, DEFAULT_CLASS_LINKS, DEFAULT_GI_LINK } = await import('../../../src/domain/trialTexts');
    const { signReviewedText: clientSign } = await import('../../../src/domain/reviewSignature');
    const row = { studentName: 'Sample Student', firstName: 'Sample' };
    const out = [
      templateFor('why-absent', 'Pat', row),
      templateFor('why-present', 'Pat', row),
      whyPresentDraftText({ parentName: 'Pat', studentName: 'Sample Student' }),
      absenceText('Pat', [{ rowId: 'r', firstName: 'Sam', classLabel: 'Mon 3:10pm Little Dragons', pronoun: 'he' }]),
      ...['new', 'contacted'].flatMap((stage) => [1, 4].map((step) => draftFor({ id: 'r', name: 'Sample Student', firstName: 'Sample', gender: 'F' } as never, { stage, step } as never, 'Pat'))),
      checkinDraft({ student: { firstName: 'Sample', name: 'Sample Student', gender: 'M' } } as never, { kind: 'no-class' } as never, 'Pat', '2026-11-18'),
      ...REQUEST_TYPES.map((t) => replyDraft(t, { guardian: 'Pat', student: 'Sample' })),
      checkInDraftText({ parentName: 'Pat', studentName: 'Sample' }),
      trialOutcomeText({ guardianFirst: 'Pat', kids: [{ rowId: 'r', firstName: 'Sam', classLabel: 'Mon 3:10pm Little Dragons', classCode: 'ID_01', pronoun: 'he', outcome: 'well' }], date: '2026-11-18', today: '2026-11-18', links: DEFAULT_CLASS_LINKS, giLink: DEFAULT_GI_LINK }),
    ];
    for (const t of out) {
      expect(t).not.toMatch(/Aloha|Mahalo|mahalo|Mindful Martial Arts|Coach Gabe|mindfulmartialarts\.org\/book/);
    }
    expect(out[0]).toBe("Hi Pat, we're missing Sample at class right now. Is everything alright? Hope to see you soon! - Sample Dojo team");
    expect(out[1]).toContain('https://sample-dojo.example/book-a-makeup (code MAKEUP)');
    expect(out[1]).toMatch(/Thanks! - Sample Dojo team$/);
    // v1.14: the absence draft has no sign-off; the server adds the studio's absence sign-off at send time.
    expect(out[3]).toBe('Hi Pat, we missed Sam in the Little Dragons class today! Hope all is well. Will we see him back on the mats next week?');
    expect(out[out.length - 1]).toMatch(/^Hello Pat, Sensei Riley here following up personally\./);
    expect(out[out.length - 1]).toMatch(/-Sensei Riley$/);
    expect(clientSign(out[0], { label: 'Sensei Jordan', head: false } as never)).toBe(
      "Hi Pat, we're missing Sample at class right now. Is everything alright? Hope to see you soon!\nThanks, Sensei Jordan (drafted with some AI help)",
    );
  });
});

describe('server voice', () => {
  it('equals the app config voice for every studio (one source of truth, checked here)', () => {
    for (const id of Object.keys(STUDIO_VOICES)) {
      const s = studioFor(id);
      const v = studioVoice(id);
      expect(v.name, id).toBe(s.name);
      for (const k of ['teamSignOff', 'teamSignature', 'reviewedSignatureTemplate', 'headCoachPersonalSignOff', 'headCoachName', 'aiDescription'] as const) expect(v[k], `${id}.${k}`).toBe(s.voice[k]);
    }
    expect(Object.keys(STUDIO_VOICES).sort()).toEqual(Object.keys(STUDIO_EXTRAS).sort());
  });

  it('signs and prompts in the studio voice', () => {
    const v = studioVoice('sample-dojo');
    const r = { key: 'jordan', title: 'Sensei', first: 'Jordan' };
    expect(signReviewedText('Hi Pat! See you soon. - Sample Dojo team', r, v)).toBe('Hi Pat! See you soon.\nThanks, Sensei Jordan (drafted with some AI help)');
    expect(signReviewedText('Thanks! -Sensei Riley', r, v)).toBe('Thanks!\nThanks, Sensei Jordan (drafted with some AI help)');
    expect(aiSystemPrompt(v)).toMatch(/^You edit short SMS messages from Sample Dojo \(a family karate dojo in Boulder, Colorado\)/);
  });

  it('STUDIO_ID: default MiMA; unknown refused; the fictional demo refused on production', () => {
    const env = { AIRTABLE_PAT: 'patFAKE.' + 'a'.repeat(40), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
    expect(loadSecureConfig(env).voice.name).toBe('Mindful Martial Arts');
    expect(loadSecureConfig({ ...env, STUDIO_ID: 'sample-dojo' }).voice.name).toBe('Sample Dojo');
    expect(() => loadSecureConfig({ ...env, STUDIO_ID: 'nope' })).toThrow(/Unknown STUDIO_ID/);
    expect(() => loadSecureConfig({ ...env, STUDIO_ID: 'sample-dojo', AIRTABLE_PROFILE: 'production' })).toThrow(/fictional/);
  });

  it('a production build refuses VITE_STUDIO and drops demo studios', () => {
    expect(fs.readFileSync('vite.config.ts', 'utf8')).toMatch(/Refusing VITE_STUDIO=.* in a production build/);
    expect(fs.readFileSync('src/config/gymConfig.ts', 'utf8')).toMatch(/import\.meta\.env\.VITE_API_MODE === 'production' \? \{\}/);
  });
});
