// Per handler instance. Share in-flight reads, retain complete results briefly,
// and evict failures so a 503 can be retried immediately.
export function readCache<T>(ttlMs: number, limit: number, now: () => number) {
  const entries = new Map<string, { expires: number; value: Promise<T> }>();

  return (key: string, load: () => Promise<T>): Promise<T> => {
    const current = entries.get(key);
    if (current && current.expires > now()) return current.value;
    entries.delete(key);
    if (entries.size >= limit) {
      const oldest = entries.keys().next();
      if (!oldest.done) entries.delete(oldest.value);
    }
    const result = {
      expires: Infinity,
      value: Promise.resolve().then(load).then((data) => {
        result.expires = now() + ttlMs;
        return data;
      }, (error: unknown) => {
        if (entries.get(key) === result) entries.delete(key);
        throw error;
      }),
    };
    entries.set(key, result);
    return result.value;
  };
}
