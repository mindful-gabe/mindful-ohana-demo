import { dataHealthIssues, type DataHealthIssue, type DataHealthItem, type DataHealthPage } from '../../src/admin/dataHealthTypes';
import type { AdminClass, SquareCheck } from '../../src/admin/types';

export const HEALTH_PAGE_SIZE = 25;
export const HEALTH_ATTENDANCE_DAYS = 60;
type HealthClass = Pick<AdminClass, 'id' | 'name' | 'code' | 'available'>;

export function healthParams(query: URLSearchParams) {
  const issue = dataHealthIssues.find((key) => key === query.get('issue'));
  const rawPage = query.get('page') ?? '1';
  if (!issue || query.getAll('issue').length !== 1 || query.getAll('page').length > 1 ||
      [...query.keys()].some((key) => key !== 'issue' && key !== 'page') || !/^[1-9]\d{0,2}$/.test(rawPage)) return null;
  return { issue, page: Number(rawPage) };
}

export function healthPage<T>(rows: T[], page: number) {
  const start = (page - 1) * HEALTH_PAGE_SIZE;
  return { items: rows.slice(start, start + HEALTH_PAGE_SIZE), total: rows.length, pageSize: HEALTH_PAGE_SIZE };
}

export function classHealth(
  classes: HealthClass[],
  issue: Extract<DataHealthIssue, 'negative-spots' | 'square-mismatch'>,
  page: number,
  square: Record<string, SquareCheck> = {},
): DataHealthPage {
  const items: DataHealthItem[] = [];
  let unchecked = 0;
  for (const { id, name, code, available } of classes) {
    if (issue === 'negative-spots') {
      if (available !== null && available < 0) items.push({ id, title: name, detail: `${available} spots available`, classId: id });
      continue;
    }
    const check = code ? square[code] : undefined;
    if (check?.status !== 'checked' || available === null) {
      unchecked += 1;
      continue;
    }
    const sellable = Math.max(0, available);
    if (check.available !== sellable) items.push({
      id, title: name, detail: `Square: ${check.available} · Airtable: ${sellable}`, classId: id,
    });
  }
  return { ...healthPage(items.sort((a, b) => a.title.localeCompare(b.title)), page), ...(issue === 'square-mismatch' ? { unchecked } : {}) };
}
