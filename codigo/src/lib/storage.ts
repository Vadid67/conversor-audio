/** Preferencias guardadas en este navegador (ajustes, perfiles propios, tema). */
import { DEFAULT_COMPRESS, type CompressOptions } from './compress';
import { normalizeSettings, type Preset, type Settings } from './settings';

const KEY = 'conversor-audio:v1';

export interface Stored {
  settings: Settings;
  compress: CompressOptions;
  tab: 'convert' | 'compress' | 'clip';
  presets: Preset[];
  theme: 'auto' | 'light' | 'dark';
}

export function loadStored(): Stored {
  let raw: Partial<Stored> = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Stored>;
  } catch {
    raw = {};
  }
  return {
    settings: normalizeSettings(raw.settings ?? {}),
    compress: { ...DEFAULT_COMPRESS, ...(raw.compress ?? {}) },
    tab: raw.tab === 'compress' || raw.tab === 'clip' ? raw.tab : 'convert',
    presets: Array.isArray(raw.presets) ? raw.presets.filter((p) => p && p.id && p.name && p.settings) : [],
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'auto',
  };
}

export function saveStored(data: Stored): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* almacenamiento lleno o bloqueado: no es grave */
  }
}
