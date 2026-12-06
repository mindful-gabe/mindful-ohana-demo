import { createPayrollRoutes } from './payrollClock.mjs';
import { createClockSchedule } from './clockV2.mjs';
import { createNotifications } from './notifications.mjs';
import { createPayrollSync } from './payrollSync.mjs';
export function createClockRuntime(cfg, deps) {
  const notifications = createNotifications(deps);
  const getSchedule = createClockSchedule({ ...deps, settings: cfg.timeTracking, tz: cfg.timezone, requireCalendar: !!cfg.closuresIcs });
  const syncShift = createPayrollSync({ ...deps, enabled: cfg.payrollSync, transport: cfg.payrollTransport, tz: cfg.timezone });
  const payroll = createPayrollRoutes(cfg, { ...deps, notifications, getSchedule, syncShift });
  return { payroll, notifications };
}
