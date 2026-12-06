/** @vitest-environment happy-dom */
// Platform phase 4: MiMA's trial/store links, purchase catalog, Lost & Found texts/page, and day boundary are
// byte-identical to the recording taken BEFORE they moved into the studio config (GEN=1 regenerates).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { DEFAULT_CLASS_LINKS, DEFAULT_GI_LINK, mergeClassLinks } from '../../../src/domain/trialTexts';
import { PURCHASE_CATEGORIES, PURCHASE_ITEMS, itemUrl, priceText } from '../../../src/domain/purchaseCatalog';
import { lostFoundText as clientLostFoundText } from '../../../src/state/lostFound';
// @ts-expect-error plain .mjs
import { claimNotice, lostFoundText, renderLostPage } from '../../../server/lostFound.mjs';

const GOLDEN = 'tests/platform/phase4/mima-studio-data.golden.json';

function capture() {
  const items = [{ id: 'lf1', foundOn: '2026-11-16', note: 'Blue water bottle', photos: ['/api/lost/photo/lf1/0', '/api/lost/photo/lf1/1'] }, { id: 'lf2', foundOn: '2026-11-14', note: '', photos: ['/api/lost/photo/lf2/0'] }];
  return {
    classLinks: DEFAULT_CLASS_LINKS,
    giLink: DEFAULT_GI_LINK,
    merged: mergeClassLinks([{ code: 'ID_02', when: 'Mon 4', link: 'https://example.invalid/x' }]),
    categories: PURCHASE_CATEGORIES,
    items: PURCHASE_ITEMS,
    urls: PURCHASE_ITEMS.map((i) => [i.key, itemUrl(i)]),
    prices: PURCHASE_ITEMS.map((i) => [i.key, priceText(i, { [i.squareId ?? 'none']: 4500 })]),
    lostFoundTextClient: clientLostFoundText('https://attendance.example.invalid/'),
    lostFoundTextServer: lostFoundText('https://attendance.example.invalid/'),
    lostPage: renderLostPage(items),
    lostPageEmpty: renderLostPage([], { notice: claimNotice('ok') }),
    lostPageNamed: renderLostPage(items, { studioName: 'Mindful Martial Arts' }),
    notices: ['ok', 'rate', 'bad'].map((k) => claimNotice(k)), // (k) => …: phase 4 added a second (voice) parameter
  };
}

describe('MiMA studio data (golden)', () => {
  it('links, catalog and Lost & Found wording unchanged', () => {
    const now = JSON.parse(JSON.stringify(capture()));
    if (process.env.GEN === '1') fs.writeFileSync(GOLDEN, JSON.stringify(now, null, 1) + '\n');
    expect(JSON.stringify(now)).toBe(JSON.stringify(JSON.parse(fs.readFileSync(GOLDEN, 'utf8'))));
  });
});
