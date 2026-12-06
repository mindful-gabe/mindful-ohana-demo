// v1.14.64: the one Admin sheet (MIMA_ADMIN_HUB) is open. Its own module so the lock cleanup can close it (v1.14.68).
import { signal } from '@preact/signals';

export const adminHubOpen = signal(false);
