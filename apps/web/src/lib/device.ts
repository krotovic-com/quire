import type { ReadingPosition } from '@quire/shared';
import type { T } from './i18n';

/** "Safari on iPhone", "Chrome on Windows"… from a user-agent string. */
export function describeDevice(t: T, ua: string | null): string {
  if (!ua) return t('devices.unknown');
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : null;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  if (browser && os) return t('devices.browserOn', { browser, os });
  return browser ?? os ?? ua.slice(0, 40);
}

/** What to call a device that synced a reading position: your name for it, else its browser and system. */
export function deviceLabel(t: T, p: Pick<ReadingPosition, 'deviceId' | 'deviceName' | 'userAgent'>): string {
  if (p.deviceName) return p.deviceName;
  if (p.deviceId === 'legacy') return t('progress.earlierDevice');
  return describeDevice(t, p.userAgent);
}
