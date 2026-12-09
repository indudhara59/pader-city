/**
 * Small persistence layer on localStorage. Storage can be unavailable
 * (private mode, blocked cookies, embedded previews), so every access is
 * guarded and the game simply runs without saving in that case.
 */
function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<T>) } : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved; the game continues normally.
  }
}

export interface Progress {
  money: number;
  /** Times each mission has been passed. */
  completed: Record<string, number>;
  /** Fastest time (s) per mission. */
  best: Record<string, number>;
}

export interface Settings {
  volume: number;
  mouseSensitivity: number;
  quality: 'high' | 'low';
  /** Glow around lights at night (high quality only). */
  glow: boolean;
}

const PROGRESS_KEY = 'pader-city.progress.v1';
const SETTINGS_KEY = 'pader-city.settings.v1';

export const DEFAULT_SETTINGS: Settings = { volume: 0.8, mouseSensitivity: 1, quality: 'high', glow: true };

export function loadProgress(): Progress {
  return read<Progress>(PROGRESS_KEY, { money: 0, completed: {}, best: {} });
}

export function saveProgress(progress: Progress): void {
  write(PROGRESS_KEY, progress);
}

/** Forget money, passed missions and best times. */
export function clearProgress(): Progress {
  const fresh: Progress = { money: 0, completed: {}, best: {} };
  saveProgress(fresh);
  return fresh;
}

export function loadSettings(): Settings {
  return read<Settings>(SETTINGS_KEY, DEFAULT_SETTINGS);
}

export function saveSettings(settings: Settings): void {
  write(SETTINGS_KEY, settings);
}
