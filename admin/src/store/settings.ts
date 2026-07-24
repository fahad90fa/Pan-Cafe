import { create } from 'zustand';
import type { SettingsDTO } from '@pancafe/shared';
import { api } from '../api/client';

interface SettingsState {
  settings: SettingsDTO | null;
  load: () => Promise<void>;
  save: (patch: Partial<SettingsDTO>) => Promise<void>;
}

export const useSettings = create<SettingsState>((set) => ({
  settings: null,
  load: async () => {
    const settings = await api.get<SettingsDTO>('/settings');
    set({ settings });
  },
  save: async (patch) => {
    const settings = await api.patch<SettingsDTO>('/settings', patch);
    set({ settings });
  },
}));
