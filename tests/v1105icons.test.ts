// v1.10.5 (Gabe, 18 Nov 2026 1:01 PM HST): TEST and LIVE get different home-screen icons, chosen at build time.
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { buildEnvironment, envIndexHtml, iconFile } from '../vite.config';

const out: string[] = [];
function build(env: 'test' | 'live') {
  const dir = `dist-icontest-${env}`;
  out.push(dir);
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', dir, '--emptyOutDir'], {
    env: { ...process.env, VITE_API_MODE: 'production', MIMA_BUILD_ENV: env }, stdio: 'inherit',
  });
  return dir;
}
afterAll(() => out.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('v1.10.5 build-time icon choice', () => {
  it('picks the environment from MIMA_BUILD_ENV, else the test git branch, else live', () => {
    expect(buildEnvironment({ MIMA_BUILD_ENV: 'test' })).toBe('test');
    expect(buildEnvironment({ MIMA_BUILD_ENV: 'live', GITHUB_REF_NAME: 'test' })).toBe('live');
    expect(buildEnvironment({ GITHUB_REF_NAME: 'test' })).toBe('test');
    expect(buildEnvironment({ GITHUB_REF_NAME: 'main' })).toBe('live');
    expect(buildEnvironment({})).toBe('live');
  });
  it('live html is unchanged; test html gets the TEST title and icons', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    expect(envIndexHtml(html, 'live')).toBe(html);
    const t = envIndexHtml(html, 'test');
    expect(t).toContain('<title>TEST Mindful MA</title>');
    expect(t).toContain('href="/icons/test-apple-touch-icon.png"');
    expect(iconFile('live', 'icon-192')).toBe('icons/icon-192.png');
  });
  it('the TEST build references and ships the test icons; the LIVE build the live icons, byte for byte', () => {
    const t = build('test');
    const th = fs.readFileSync(`${t}/index.html`, 'utf8');
    expect(th).toContain('/icons/test-apple-touch-icon.png');
    expect(th).toContain('TEST Mindful MA');
    const tm = fs.readFileSync(`${t}/manifest.webmanifest`, 'utf8');
    expect(tm).toContain('icons/test-icon-192.png');
    expect(tm).toContain('icons/test-icon-maskable-512.png');
    expect(fs.readFileSync(`${t}/icons/test-apple-touch-icon.png`).equals(fs.readFileSync('public/icons/apple-touch-icon.png'))).toBe(true);

    const l = build('live');
    const lh = fs.readFileSync(`${l}/index.html`, 'utf8');
    expect(lh).toContain('href="/icons/apple-touch-icon.png"');
    expect(lh).not.toContain('test-apple');
    expect(lh).toContain('<title>Mindful MA</title>');
    const lm = fs.readFileSync(`${l}/manifest.webmanifest`, 'utf8');
    expect(lm).toContain('icons/icon-192.png');
    expect(lm).not.toContain('test-icon');
    expect(fs.existsSync(`${l}/icons/test-apple-touch-icon.png`)).toBe(false);
    expect(fs.readFileSync(`${l}/icons/apple-touch-icon.png`).equals(fs.readFileSync('public/icons/apple-touch-icon.png'))).toBe(true);
  }, 120_000);
});
