// Platform (multi-studio): MiMA's exact behavior is the default of the studio config, and the config holds no Airtable
// IDs (those stay on the server). If one of these fails, either the config or a hard-coded string drifted.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { buildStudio, greet, reviewedSignature, studio, studioFor, teamSignOff, validateStudio, STUDIO_EXTRAS } from '../../src/config/studio';
import { gymConfig } from '../../src/config/gymConfig';
import { STUDIO_TZ } from '../../src/domain/dates';
import { TEAM_SIGNOFF } from '../../src/domain/makeupInvestigation';
import { LOGO_PATH } from '../../src/ui/logoPath';
// @ts-expect-error plain .mjs server module
import { STUDIO_DATA, studioData, validateStudioData } from '../../server/studio.mjs';
// @ts-expect-error plain .mjs server module
import { TEAM_SIGNATURE, signReviewedText, DEFAULT_REVIEWERS } from '../../server/reviewers.mjs';
// @ts-expect-error plain .mjs server module
import { PROFILES, LIVE_BASE_ID } from '../../server/config.mjs';
// @ts-expect-error plain .mjs server module
import { PINNED_TABLE } from '../../server/secure.mjs';

const read = (p: string) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('studio config defaults = MiMA today', () => {
  it('identity, time zone, voice and branding', () => {
    expect(studio.id).toBe('mima');
    expect(studio.name).toBe('Mindful Martial Arts');
    expect(studio.shortName).toBe('MiMA');
    expect(studio.timezone).toBe('Pacific/Honolulu');
    expect(studio.location).toBe('Kihei, Maui, Hawaii');
    expect(studio.voice.greeting).toBe('Aloha');
    expect(studio.voice.thanks).toBe('Mahalo');
    expect(studio.voice.teamSignOff).toBe('- Mindful Martial Arts team');
    expect(studio.branding.appName).toBe('Mindful MA');
    expect(studio.branding.colors.logoFill).toBe('#FFD731');
    expect(studio.staffTitles).toEqual({ headCoach: 'Head Coach', coach: 'Coach', assistant: 'Assistant Coach' });
    expect(studio.ranks).toBe(gymConfig.beltSystem);
    expect(studio.operations.officeDay).toBe('Tuesday');
  });

  it('the values the app already used come from the config (no behavior change)', () => {
    expect(STUDIO_TZ).toBe(studio.timezone);
    expect(TEAM_SIGNOFF).toBe(studio.voice.teamSignOff);
    expect(teamSignOff()).toBe('- Mindful Martial Arts team');
    expect(greet('Kalani')).toBe('Aloha Kalani');
  });

  it('the reviewed-by signature equals the server one, character for character', () => {
    const fromConfig = reviewedSignature('Coach Milo');
    expect(fromConfig).toBe('Aloha, Coach Milo (drafted with some AI help)');
    const signed = signReviewedText('Aloha Kai, see you Tuesday! - Mindful Martial Arts team', DEFAULT_REVIEWERS[1]);
    expect(signed).toBe(`Aloha Kai, see you Tuesday!\n${fromConfig}`);
  });

  it('phase 3: the family-text templates read the config (no studio words left hard-coded)', () => {
    for (const f of ['src/domain/whyPresent.ts', 'src/domain/checkInAndInvite.ts', 'src/domain/absenceTexts.ts', 'src/domain/pipeline.ts', 'src/domain/retention.ts', 'src/domain/requests.ts', 'src/domain/trialTexts.ts', 'src/domain/reviewSignature.ts', 'src/state/messages.ts', 'server/reviewers.mjs', 'src/state/lostFound.ts', 'server/lostFound.mjs', 'src/domain/purchaseCatalog.ts']) { // phase 4: + Lost & Found, catalog
      const code = read(f)
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      expect(code, f).not.toMatch(/`Aloha |Mahalo!|- Mindful Martial Arts team'|-Coach Gabe"/);
    }
    expect(read('src/lib/hstDay.ts')).toContain('STUDIO_TZ'); // phase 4: the studio zone from config (MiMA = Pacific/Honolulu)
    expect(read('index.html')).toContain(`<title>${studio.branding.appName}</title>`);
    expect(read('vite.config.ts')).toContain('name: PWA.appName'); // phase 4: from the studio config (branding.appName)
    expect(read('src/styles/app.css').toLowerCase()).toContain(studio.branding.colors.background.toLowerCase());
    expect(LOGO_PATH.length).toBeGreaterThan(100);
  });

  it('validates, and has no Airtable IDs in the app config', () => {
    expect(validateStudio(studio)).toEqual([]);
    expect(JSON.stringify(STUDIO_EXTRAS)).not.toMatch(/\b(app|tbl|fld)[A-Za-z0-9]{14}\b/);
    const bad = buildStudio(gymConfig, { ...STUDIO_EXTRAS.mima, voice: { ...STUDIO_EXTRAS.mima.voice, reviewedSignatureTemplate: 'no slot' }, branding: { ...STUDIO_EXTRAS.mima.branding, colors: { ...STUDIO_EXTRAS.mima.branding.colors, brand: 'blue' } } });
    expect(validateStudio(bad)).toEqual(expect.arrayContaining(['voice.reviewedSignatureTemplate needs {reviewer}', 'branding.colors.brand must be #rrggbb']));
    expect(() => studioFor('nope')).toThrow();
  });

  it('a second studio is data only: same shape, its own values', () => {
    const other = buildStudio(
      { ...gymConfig, gymId: 'dojo2', name: 'Harbor Dojo', shortName: 'HD', timezone: 'America/Los_Angeles', signOff: '- Harbor Dojo team' },
      { ...STUDIO_EXTRAS.mima, studioId: 'dojo2', voice: { ...STUDIO_EXTRAS.mima.voice, greeting: 'Hi', thanks: 'Thanks', teamSignature: '- Harbor Dojo', reviewedSignatureTemplate: '- {reviewer} (drafted with some AI help)' } },
    );
    expect(greet('Sam', other)).toBe('Hi Sam');
    expect(teamSignOff(other)).toBe('- Harbor Dojo team');
    expect(reviewedSignature('Coach Lee', other)).toBe('- Coach Lee (drafted with some AI help)');
    expect(reviewedSignature('Coach Lee', other)).toBe('- Coach Lee (drafted with some AI help)');
  });
});

describe('server studio data map (IDs stay server-side)', () => {
  it('composes the constants the server already uses, and validates', () => {
    const s = studioData('mima');
    expect(s.airtable.liveBaseId).toBe(LIVE_BASE_ID);
    expect(s.airtable.profiles).toBe(PROFILES);
    expect(s.airtable.tables.attendance).toBe(PINNED_TABLE);
    expect(s.airtable.neverWrite).toContain('attendance_code');
    expect(s.voice.reviewedTeamSignature).toBe(TEAM_SIGNATURE);
    expect(s.voice.teamSignOff).toBe(studio.voice.teamSignOff);
    expect(s.name).toBe(studio.name);
    expect(s.timezone).toBe(studio.timezone);
    expect(s.reviewers).toBe(DEFAULT_REVIEWERS);
    expect(validateStudioData(s)).toEqual([]);
    expect(Object.keys(STUDIO_DATA)).toEqual(['mima']);
  });
});
