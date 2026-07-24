import { create } from 'zustand';
import type { StaffUserDTO } from '@pancafe/shared';
import { api, refreshSession, setAccessToken, setAuthFailureHandler } from '../api/client';
import { disconnectSocket } from '../api/socket';

interface AuthState {
  staff: StaffUserDTO | null;
  ready: boolean;
  bootstrap: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  setStaff: (staff: StaffUserDTO) => void;
}

export const useAuth = create<AuthState>((set, get) => ({
  staff: null,
  ready: false,

  bootstrap: async () => {
    setAuthFailureHandler(() => {
      setAccessToken(null);
      disconnectSocket();
      set({ staff: null });
    });
    const refreshed = await refreshSession();
    set({ staff: refreshed?.staff ?? null, ready: true });
  },

  login: async (username, password) => {
    const data = await api.post<{ accessToken: string; staff: StaffUserDTO }>('/auth/login', {
      username,
      password,
    });
    setAccessToken(data.accessToken);
    set({ staff: data.staff });
  },

  logout: async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setAccessToken(null);
    disconnectSocket();
    set({ staff: null });
  },

  changePassword: async (currentPassword, newPassword) => {
    await api.post('/auth/change-password', { currentPassword, newPassword });
    const staff = get().staff;
    if (staff) set({ staff: { ...staff, mustChangePassword: false } });
  },

  setStaff: (staff) => set({ staff }),
}));
