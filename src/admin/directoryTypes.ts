export interface GuardianContact {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  students: string[];
}

export interface GuardianSearchResult {
  contacts: GuardianContact[];
  total: number;
  pageSize: number;
}

export type SettingsSite = 'TEST' | 'LIVE';

export interface AdminFeatureSettings {
  currentSite: SettingsSite;
  flags: { name: string; label: string; TEST: boolean; LIVE: boolean }[];
}
