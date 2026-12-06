import type { Window as HappyWindow } from 'happy-dom';

// UI suites inject their own API responses. Leave incidental browser requests offline.
if (typeof window !== 'undefined' && 'happyDOM' in window) {
  const browser = window as unknown as HappyWindow;
  browser.happyDOM.settings.fetch.interceptor = {
    beforeAsyncRequest: async () => new browser.Response(null, { status: 503 }),
    beforeSyncRequest: () => { throw new Error('Tests must stub HTTP requests'); },
  };
}
