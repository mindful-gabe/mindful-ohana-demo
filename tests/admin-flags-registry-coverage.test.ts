/** @vitest-environment node */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildFeatureFlagsView, codeMimaNames, isConfigName } from '../netlify/admin/featureFlagsView';
import { featureSettings } from '../netlify/admin/featureSettings';

function scan(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry): string[] => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return scan(file);
    if (!/\.(?:[cm]?js|[cm]?ts)$/.test(entry.name)) return [];
    let source = readFileSync(file, 'utf8');
    // The inventory must not prove its own completeness or retain removed names.
    if (file === path.join('netlify', 'admin', 'featureFlagsView.ts'))
      source = source.replace(/export const codeMimaNames:[\s\S]*?\n\];/, '');
    return source.match(/\bMIMA_[A-Z0-9_]+\b/g) ?? [];
  });
}

it('reports the source scan minus the imported registry, without requiring a complete registry', () => {
  const scanned = [...new Set([...scan('server'), ...scan('netlify')])].sort();
  const registered = new Set(featureSettings({}, 'test', '').flags.map(({ name }) => name));
  expect([...codeMimaNames].sort()).toEqual(scanned);
  const missing = scanned.filter((name) => !registered.has(name) && !isConfigName(name));
  expect(buildFeatureFlagsView({}, 'test', '').notInRegistry).toEqual(missing);
  // Informational gaps are expected; values of these names are never inspected.
  expect(missing).toContain('MIMA_ADMIN_TRENDS');
  expect(missing.some((name) => /HASH|SECRET|KEY|TOKEN/.test(name))).toBe(false);
});
