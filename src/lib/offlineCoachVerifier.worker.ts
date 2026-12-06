import type { OfflineCoachVerifier } from '../api/contract';
import { verifyOfflineCoach } from './offlineCoachVerifier';

self.onmessage = async ({ data }: MessageEvent<{ pin: string; copy: OfflineCoachVerifier }>) => {
  try {
    self.postMessage(await verifyOfflineCoach(data.pin, data.copy));
  } catch {
    self.postMessage(null);
  }
};
