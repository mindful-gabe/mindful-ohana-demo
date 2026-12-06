/** @vitest-environment happy-dom */
// Platform phase 4: store links / catalog, Lost & Found wording, home-screen app and time zone come from the studio
// config. MiMA = the old values (goldens + this file); Sample Dojo gets its own.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { studioFor, validateStudio } from '../../../src/config/studio';
import { studioIndexHtml, studioPwa } from '../../../vite.config';
// @ts-expect-error plain .mjs
import { STUDIO_VOICES } from '../../../server/voice.mjs';
// @ts-expect-error plain .mjs
import { claimNotice, lostFoundText, renderLostPage } from '../../../server/lostFound.mjs';

describe('phase 4 config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('both studios validate; server copies of time zone and Lost & Found wording equal the app config', () => {
    for (const id of ['mima', 'sample-dojo']) {
      const s = studioFor(id);
      expect(validateStudio(s), id).toEqual([]);
      expect(STUDIO_VOICES[id].timezone, id).toBe(s.timezone);
      expect(STUDIO_VOICES[id].lostFound, id).toEqual(s.voice.lostFound);
    }
  });

  it('home-screen app: MiMA index.html and manifest values are exactly the old ones; Sample Dojo gets its own', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const mima = studioPwa('mima');
    expect(studioIndexHtml(html, mima)).toBe(html);
    expect(mima).toMatchObject({ appName: 'Mindful MA', appShortName: 'Mindful MA', description: 'Mindful Martial Arts iPad attendance', backgroundColor: '#E9F5FF', themeColor: '#E9F5FF' /* v1.14.10: theme-color = the page blue (was the old cream; fuzzy iPhone top) */, cacheIdPrefix: 'mima-attendance' });
    const sd = studioIndexHtml(html, studioPwa('sample-dojo'));
    expect(sd).toContain('<title>Sample Dojo Attendance</title>');
    expect(sd).toContain('content="Dojo"');
    expect(sd).not.toMatch(/MiMA|Mindful/);
    expect(() => studioPwa('../secrets')).toThrow(/Unknown studio/);
  });

  it('Sample Dojo: store links, catalog, prices, Lost & Found text and day boundary are its own', async () => {
    vi.stubEnv('VITE_STUDIO', 'sample-dojo');
    vi.resetModules();
    const { DEFAULT_CLASS_LINKS, DEFAULT_GI_LINK } = await import('../../../src/domain/trialTexts');
    const { PURCHASE_ITEMS, PURCHASE_CATEGORIES, itemUrl, priceText } = await import('../../../src/domain/purchaseCatalog');
    const { lostFoundText: clientText } = await import('../../../src/state/lostFound');
    const { hstEndOfDay } = await import('../../../src/lib/hstDay');
    const all = JSON.stringify({ DEFAULT_CLASS_LINKS, DEFAULT_GI_LINK, PURCHASE_ITEMS, PURCHASE_CATEGORIES, urls: PURCHASE_ITEMS.map(itemUrl) });
    expect(all).not.toMatch(/mindfulmartialarts|Gabe/);
    expect(DEFAULT_CLASS_LINKS[0].link).toBe('https://sample-dojo.example/join/little-dragons-mon');
    expect(priceText(PURCHASE_ITEMS[0], {})).toBe('Price set by Sensei Riley');
    expect(clientText('https://sample-dojo.example/')).toBe('Hello! Something was left at the dojo today. Is it yours? See photos: https://sample-dojo.example/lost. Thanks! - Sample Dojo Team');
    expect(hstEndOfDay(Date.parse('2026-11-16T06:00:00-07:00'))).toBe(Date.parse('2026-11-16T23:59:59-07:00'));
  });

  it('server Lost & Found page and text in the Sample Dojo voice', () => {
    const v = STUDIO_VOICES['sample-dojo'];
    const page = renderLostPage([], { voice: v, notice: claimNotice('ok', v) });
    expect(page).toContain('Lost &amp; Found · Sample Dojo');
    expect(page).toContain('Nothing waiting right now. Thanks!');
    expect(page).toContain('Thanks! We got your message');
    expect(page).not.toMatch(/Mahalo|Mindful/);
    expect(lostFoundText('https://x.example', v)).toMatch(/^Hello! .* https:\/\/x\.example\/lost\. Thanks! - Sample Dojo Team$/);
  });
});
