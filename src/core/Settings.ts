// SettingsManager + LocalStorageManager in one small file.
// Storage can throw inside sandboxed iframes (Safari, private mode), so every call is guarded.
export interface Settings {
  master: number;
  music: number;
  sfx: number;
  ambience: number;
  quality: 'high' | 'low';
  shake: boolean;
}

const DEFAULTS: Settings = { master: 0.8, music: 0.6, sfx: 0.85, ambience: 0.7, quality: 'high', shake: true };
const K_SETTINGS = 'dungeonbreak.settings.v1';
const K_BEST = 'dungeonbreak.bestTime.v1';
const K_ESCAPES = 'dungeonbreak.escapes.v1';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked: settings just won't persist */ }
}

export class SettingsManager {
  data: Settings;
  private listeners: ((s: Settings) => void)[] = [];

  constructor() {
    this.data = { ...DEFAULTS, ...read<Partial<Settings>>(K_SETTINGS, {}) };
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]) {
    this.data[key] = value;
    write(K_SETTINGS, this.data);
    this.listeners.forEach((l) => l(this.data));
  }

  onChange(fn: (s: Settings) => void) { this.listeners.push(fn); }

  get bestTime(): number | null { return read<number | null>(K_BEST, null); }
  get escapes(): number { return read<number>(K_ESCAPES, 0); }

  // Returns true when this run is a new record.
  recordEscape(seconds: number): boolean {
    write(K_ESCAPES, this.escapes + 1);
    const best = this.bestTime;
    if (best === null || seconds < best) { write(K_BEST, seconds); return true; }
    return false;
  }
}
