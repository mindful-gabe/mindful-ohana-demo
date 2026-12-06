// Server-only scope and field mapping; the business workflow is shared with the offline mock.
import { ENROLL_FIELDS, enrollmentWriteScope } from './enrollmentRules.mjs';
import { createEnrollmentWriteEngine } from '../src/shared/enrollmentWrites.mjs';
export { ENROLL_PATH } from '../src/shared/enrollmentWrites.mjs';
export function createEnrollmentWriteRoutes(cfg, deps) {
  const route = createEnrollmentWriteEngine({ enabled: true, fields: ENROLL_FIELDS }, deps);
  return async (input) => {
    if (!enrollmentWriteScope(cfg)) return [404, { error: 'route' }];
    return route(input);
  };
}
