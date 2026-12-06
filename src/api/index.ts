// Phase 1: the app uses the in-browser mock proxy with TEST fixtures, scoped to the active
// gym. No network calls to Airtable (or anywhere else) are made for data.
//
// v1.5.2-dev TEST hookup: a build made with VITE_API_MODE=test-proxy sends the attendance
// path (studio sign-in, roster read, Present/Absent writes) to the local proxy in server/,
// which only talks to the MiMA TEST base (never appDemohSDeqkOvhL)..
// The default build (no env var) is unchanged: mock only.
// The implementation is chosen at build time: '@mima/api-impl' is ./impl.ts by default and
// ./impl.production.ts in the production build (see vite.config.ts and tsconfig.json paths).
export { api, mockApi, API_MODE, TEST_MODE } from '@mima/api-impl';

export const PHASE = 1 as const;

export * from './contract';
