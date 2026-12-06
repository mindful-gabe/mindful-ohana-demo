// v1.10.2 (old-iPad incident 18 Nov 2026): the build now targets Safari 12 / iOS 12 for SYNTAX (vite.config.ts).
// These are the few small BROWSER APIs newer than that which the app or its libraries may touch. Each one is only
// installed when missing, so nothing changes on a current iPad. Imported first in main.tsx.
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : {};
if (typeof g.globalThis === 'undefined') g.globalThis = g;

function define(obj: any, name: string, value: unknown) {
  if (obj && typeof obj[name] === 'undefined') Object.defineProperty(obj, name, { value, configurable: true, writable: true });
}

define(Object, 'fromEntries', (it: Iterable<[PropertyKey, unknown]>) => {
  const o: Record<PropertyKey, unknown> = {};
  for (const [k, v] of it) o[k as string] = v;
  return o;
});
define(Object, 'hasOwn', (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k));
define(Array.prototype, 'flat', function (this: unknown[], depth = 1): unknown[] {
  const out: unknown[] = [];
  const go = (a: unknown[], d: number) => {
    for (const x of a) Array.isArray(x) && d > 0 ? go(x, d - 1) : out.push(x);
  };
  go(this, Math.floor(Number(depth)) || 0);
  return out;
});
define(Array.prototype, 'flatMap', function (this: unknown[], fn: (x: unknown, i: number, a: unknown[]) => unknown, thisArg?: unknown) {
  return (Array.prototype as any).flat.call(this.map(fn, thisArg), 1);
});
define(Array.prototype, 'at', function (this: unknown[], i: number) {
  const n = Math.trunc(Number(i)) || 0;
  const k = n < 0 ? this.length + n : n;
  return k < 0 || k >= this.length ? undefined : this[k];
});
define(String.prototype, 'replaceAll', function (this: string, search: string | RegExp, rep: any) {
  if (search instanceof RegExp) return this.replace(search, rep);
  return this.split(String(search)).join(typeof rep === 'function' ? rep(String(search)) : String(rep));
});
if (typeof Promise !== 'undefined')
  define(Promise, 'allSettled', (ps: Iterable<unknown>) =>
    Promise.all(Array.from(ps, (p) => Promise.resolve(p).then((value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason })))),
  );
define(g, 'queueMicrotask', (fn: () => void) => {
  Promise.resolve().then(fn).catch((e) => setTimeout(() => {
    throw e;
  }));
});

export {};
