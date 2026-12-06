// User settings (settings.json). Command-line flags and environment variables win over saved values.
import fs from 'node:fs';
import os from 'node:os';
import { isAndroid, isColab } from '../util/which.js';
import { settingsFile } from './paths.js';

export interface Settings {
  name?: string;
  gpu?: boolean;
  language?: 'id' | 'en' | 'auto';
  gateway?: string;
  web?: string;
  /** the first-run guide was shown (once; it can be opened again from Help) */
  guided?: boolean;
  /**
   * Phones only: where videos are made. 'browser' (default): in the HypeFrame Web tab (the phone's Chrome, with its
   * GPU); this engine is for the AI agents. 'chrome': this engine drives the phone's Chrome over Wireless debugging.
   */
  renderHp?: 'browser' | 'chrome';
  /** the Wireless debugging port that worked last (it changes when Wireless debugging is turned on again) */
  chromeHpPort?: number;
  /** experimental: Chrome draws the frames, ffmpeg encodes them (NVIDIA NVENC when there is one, else x264) */
  ffmpegEncode?: boolean;
}

/** Phones: where videos are made (see Settings.renderHp). Elsewhere null: the engine starts its own Chrome. */
export function renderHpMode(android = isAndroid()): 'browser' | 'chrome' | null {
  if (!android) return null;
  return readSettings().renderHp === 'chrome' ? 'chrome' : 'browser';
}

export const DEFAULT_GATEWAY = 'https://api.sairipedia.com';
export const DEFAULT_WEB = 'https://hype-frame.com';

export function readSettings(): Settings {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as Settings;
  } catch {
    return {};
  }
}

export function saveSettings(s: Settings) {
  const f = settingsFile();
  fs.writeFileSync(`${f}.tmp`, JSON.stringify({ ...readSettings(), ...s }, null, 2), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
}

/**
 * Effective values: flag > environment > settings.json > default. On Android the GPU is always off: Termux's
 * Chromium has no way to the phone's GPU, and without the software renderer flags it may not open pages at all.
 */
export function resolveSettings(flags: { gateway?: string; web?: string; name?: string; gpu?: boolean; ffmpegEncode?: boolean } = {}, android = isAndroid()) {
  const s = readSettings();
  const clean = (u: string) => u.replace(/\/+$/, '');
  return {
    gateway: clean(flags.gateway || process.env.HYPEFRAME_GATEWAY_URL || s.gateway || DEFAULT_GATEWAY),
    web: clean(flags.web || process.env.HYPEFRAME_WEB_URL || s.web || DEFAULT_WEB),
    // Colab's host name is a random id that changes every session: name the device after Colab instead
    name: (flags.name || s.name || (isColab() ? 'Google Colab' : os.hostname())).slice(0, 40),
    gpu: android ? false : (flags.gpu ?? s.gpu ?? false),
    // (phones: the phone's Chrome or the web tab make the videos; nothing for ffmpeg to encode here)
    ffmpegEncode: android ? false : (flags.ffmpegEncode ?? s.ffmpegEncode ?? false),
  };
}

export function osName(): string {
  return ({ win32: 'windows', darwin: 'macos', linux: 'linux', android: 'android' } as Record<string, string>)[process.platform] || process.platform;
}
