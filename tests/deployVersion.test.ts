import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The TEST/LIVE check after a deploy reads /version.json, which vite emits from package.json.
// Keep netlify.toml's header in step so a reader of the deploy config sees the same version.
describe('deploy version', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  it('package.json has a plain x.y.z version', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it('netlify.toml header names the same version', () => {
    expect(readFileSync('netlify.toml', 'utf8').split('\n')[0]).toContain(`v${pkg.version}`);
  });
});
