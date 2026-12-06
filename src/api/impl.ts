// Default API implementation (mock demo build and the TEST-proxy build). The production build
// replaces this module with ./impl.production.ts (vite.config.ts alias), so the mock adapter,
// its fixtures and their PIN hashes are not in the production bundle.
import { ACTIVE_GYM_ID } from '../config/gymConfig';
import type { ProxyApi } from './contract';
import { HttpProxyAdapter } from './http/httpAdapter';
import { createTestHookupApi } from './http/testHookupAdapter';
import { MockProxyAdapter } from './mock/mockAdapter';

export const TEST_MODE: boolean = true;

/** 'mock' (default), 'test-proxy' (attendance via server/proxy.mjs to the TEST base) or 'production'. */
export const API_MODE: 'mock' | 'test-proxy' | 'production' = import.meta.env.VITE_API_MODE === 'test-proxy' ? 'test-proxy' : 'mock';

export const mockApi = new MockProxyAdapter(ACTIVE_GYM_ID);
export const api: ProxyApi = API_MODE === 'test-proxy' ? createTestHookupApi(mockApi, new HttpProxyAdapter('', ACTIVE_GYM_ID)) : mockApi;

// The browser demo exposes Admin through the same fixture adapter as attendance.
export const adminDemo = API_MODE === 'mock' && import.meta.env.MODE !== 'test' ? mockApi : null;
if (adminDemo) adminDemo.adminApp = true;
