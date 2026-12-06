// v1.14.52 (CALAHR round 4, item 1): collect ids asked for within a short window and fetch them in batches of `size`
// (one request per batch instead of one per id). Each ask resolves when its batch has been applied.
export function createIdBatcher(fetchBatch: (ids: string[]) => Promise<void>, { waitMs = 40, size = 25 } = {}) {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiters: (() => void)[] = [];
  async function flush() {
    timer = null;
    const ids = [...pending];
    pending.clear();
    const done = waiters;
    waiters = [];
    for (let i = 0; i < ids.length; i += size) {
      try {
        await fetchBatch(ids.slice(i, i + size));
      } catch {
        /* fetchBatch marks its own failures */
      }
    }
    for (const w of done) w();
  }
  return function ask(id: string): Promise<void> {
    pending.add(id);
    const p = new Promise<void>((r) => waiters.push(r));
    if (!timer) timer = setTimeout(() => void flush(), waitMs);
    return p;
  };
}
