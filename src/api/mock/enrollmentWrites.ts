import { createEnrollmentWriteEngine } from '../../shared/enrollmentWrites.mjs';
import { ENROLL_FIELDS, isEnrollmentWriteBody, type EnrollmentFieldMap } from '../../shared/enrollmentRules.mjs';
import { enrollmentCommandRequest, type EnrollmentClass, type EnrollmentRecord, type EnrollmentWriteAdapter, type EnrollmentWriteResponse } from '../enrollmentWrites';

/** Isolated in-memory implementation using the shared business workflow, for Gemini's screens. No network or localStorage. */
export function createEnrollmentMockAdapter(options: {
  // Optional test bridge; browser callers use the semantic field names by default.
  fields?: EnrollmentFieldMap;
  records: EnrollmentRecord[]; classes: EnrollmentClass[]; studentIds: string[];
  // UI supplies a confirmation stub; no fixture PINs, hashes, or confirmation values are retained.
  confirmPin(pin: string, actor: string): Promise<boolean>;
  actor?: { r: string; s?: string }; enabled?: boolean; now?: () => number;
}): EnrollmentWriteAdapter & { records(): EnrollmentRecord[] } {
  const fieldMap = options.fields ?? ENROLL_FIELDS;
  const records = new Map(options.records.map((r) => [r.id, structuredClone(r)]));
  const logs = new Map<string, unknown>();
  let sequence = 0;
  const route = createEnrollmentWriteEngine({ enabled: options.enabled !== false, fields: fieldMap }, {
    now: options.now, confirmPin: options.confirmPin,
    store: { async get(k) { return structuredClone(logs.get(k)); }, async set(k, v) { logs.set(k, structuredClone(v)); } },
    adapter: {
      async listEnrollments() { return { records: [...records.values()].map((r) => structuredClone(r)), complete: true }; },
      async getEnrollment(id) { return structuredClone(records.get(id) ?? null); },
      async classRecord(id) { return options.classes.find((c) => c.id === id) ?? null; },
      async studentExists(id) { return options.studentIds.includes(id); },
      async createEnrollment(fields) {
        if (!isEnrollmentWriteBody({ fields, typecast: false }, { create: true }, fieldMap)) throw new Error('field_not_allowed');
        let id: string;
        do { id = `recMOCK${String(++sequence).padStart(10, '0')}`; } while (records.has(id));
        const record = { id, fields: structuredClone(fields) };
        records.set(id, record);
        return structuredClone(record);
      },
      async patchEnrollment(id, fields, { restore = false } = {}) {
        if (!isEnrollmentWriteBody({ fields, typecast: false }, { restore }, fieldMap)) throw new Error('field_not_allowed');
        const record = records.get(id);
        if (!record) throw new Error('not_found');
        record.fields = { ...record.fields, ...structuredClone(fields) };
        return structuredClone(record);
      },
    },
  });
  const actor = options.actor ?? { r: 'admin', s: 'renee' };
  return {
    async write(command, requestId, pin): Promise<EnrollmentWriteResponse> {
      const r = enrollmentCommandRequest(command, requestId, pin);
      const [status, body] = await route({ method: 'POST', path: r.path, body: r.body, actor });
      return { status, body };
    },
    async log(requestId): Promise<EnrollmentWriteResponse> {
      const [status, body] = await route({ method: 'GET', path: '/api/enrollments/log', actor, query: new URLSearchParams({ requestId }) });
      return { status, body };
    },
    records: () => [...records.values()].map((r) => structuredClone(r)),
  };
}
