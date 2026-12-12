import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { User } from '@quire/shared';
import { api, ApiError } from './api';

const ME_KEY = 'quire.me';
/** Who is signed in. Remembered on this device so the app (and books kept offline) still open without a connection. */
async function fetchMe(): Promise<User> {
  try {
    const me = await api.me();
    try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch { /* private mode */ }
    return me;
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401) try { localStorage.removeItem(ME_KEY); } catch { /* private mode */ }
      throw e;
    }
    const cached = (() => { try { return JSON.parse(localStorage.getItem(ME_KEY) ?? 'null') as User | null; } catch { return null; } })();
    if (cached) return cached;
    throw e;
  }
}

export const forgetMe = () => { try { localStorage.removeItem(ME_KEY); } catch { /* private mode */ } };
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: fetchMe, retry: false, staleTime: 60_000 });
export const useInfo = () => useQuery({ queryKey: ['info'], queryFn: api.info, staleTime: 300_000 });
export const useLibraries = () => useQuery({ queryKey: ['libraries'], queryFn: api.libraries });
export const useSettings = (enabled = true) => useQuery({ queryKey: ['settings'], queryFn: api.settings, enabled });
export const usePresets = () => useQuery({ queryKey: ['presets'], queryFn: api.presets });

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mql = window.matchMedia(q);
    const on = () => setM(mql.matches);
    mql.addEventListener('change', on);
    return () => mql.removeEventListener('change', on);
  }, [q]);
  return m;
}

export const useIsMobile = () => useMediaQuery('(max-width: 760px)');

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : initial; } catch { return initial; }
  });
  return [v, (nv: T) => { setV(nv); try { localStorage.setItem(key, JSON.stringify(nv)); } catch { /* private mode */ } }];
}

export const initials = (name: string) => name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

const AVATAR = ['#15161A', '#0F766E', '#B45309', '#4338CA', '#7A1E2C', '#1E3A5F'];
export const avatarColor = (id: string) => AVATAR[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR.length]!;

export const formatBytes = (n: number, lang?: string) => {
  const f = (v: number) => v.toLocaleString(lang, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  return n > 1e9 ? `${f(n / 1e9)} GB` : n > 1e6 ? `${f(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
};
