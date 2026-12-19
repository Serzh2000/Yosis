// The history of successful sign-ins, for the «Входы» table of the teacher's cabinet. One JSON
// file next to the accounts file, rewritten atomically; kept small by retention.
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic-write';
import type { AccessEntry } from '../shared/telemetry';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;

export class AccessHistory {
  private entries: AccessEntry[] = [];
  private loaded = false;

  constructor(private filename: string) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = JSON.parse(await readFile(this.filename, 'utf8')) as AccessEntry[];
      if (Array.isArray(raw))
        this.entries = raw.filter((item) => item && typeof item.userId === 'string');
    } catch {
      this.entries = [];
    }
    this.loaded = true;
  }

  private async save(): Promise<void> {
    await mkdir(path.dirname(this.filename), { recursive: true, mode: 0o700 }).catch(() => {});
    await atomicWrite(this.filename, JSON.stringify(this.entries));
  }

  async add(entry: Omit<AccessEntry, 'at'>, now = Date.now()): Promise<void> {
    await this.ensureLoaded();
    this.entries.push({ ...entry, at: now });
    const edge = now - RETENTION_MS;
    this.entries = this.entries.filter((item) => item.at >= edge).slice(-MAX_ENTRIES);
    await this.save();
  }

  /** Newest first; by a login when one is named. */
  async list(
    loginOf: (userId: string) => string | undefined,
    login?: string,
  ): Promise<AccessEntry[]> {
    await this.ensureLoaded();
    const out = this.entries
      .map((item) => ({ ...item, login: loginOf(item.userId) ?? '' }))
      .filter(
        (item) =>
          item.at >= Date.now() - RETENTION_MS && item.login && (!login || item.login === login),
      )
      .sort((a, b) => b.at - a.at);
    return out;
  }

  /** Drops the entries of deleted accounts. */
  async forgetUser(userId: string): Promise<void> {
    await this.ensureLoaded();
    this.entries = this.entries.filter((item) => item.userId !== userId);
    await this.save();
  }
}

/** The device as the cabinet shows it; only coarse labels, no versions and no fingerprints. */
export interface ClientDevice {
  browser: string;
  os: string;
  deviceType: string;
  automation?: true;
}

const BROWSERS: [RegExp, string][] = [
  [/yandex/, 'Yandex Browser'],
  [/edg(?:e|a|ios)?\//, 'Edge'],
  [/opr\/|opera/, 'Opera'],
  [/firefox|fxios/, 'Firefox'],
  [/crios|chrome|chromium/, 'Chrome'],
  [/safari/, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/windows/, 'Windows'],
  [/android/, 'Android'],
  [/iphone|ipad|ipod/, 'iOS'],
  [/mac os|macintosh/, 'macOS'],
  [/cros/, 'ChromeOS'],
  [/linux/, 'Linux'],
];

const AUTOMATED =
  /bot|crawl|spider|headless|puppeteer|playwright|curl|wget|axios|python-requests|java\//i;

export function clientDevice(
  userAgent: string,
  deviceType = 'desktop',
  automation = false,
): ClientDevice {
  const ua = userAgent.toLowerCase();
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Другой браузер';
  const os = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Другая система';
  const kind = /mobile|android|iphone/.test(ua) ? 'phone' : deviceType;
  const device: ClientDevice = { browser, os, deviceType: kind };
  if (automation || AUTOMATED.test(userAgent)) device.automation = true;
  return device;
}
