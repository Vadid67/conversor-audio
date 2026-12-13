/** Utilidades pequeñas: tiempos, tamaños y números con formato español. */

/**
 * Lee un tiempo escrito por el usuario: «83», «83,5», «1:23», «1:23.4», «01:02:03».
 * Devuelve segundos o null si no se entiende.
 */
export function parseTime(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  const m = /^(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)$/.exec(t);
  if (!m) return null;
  const h = m[1] ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const s = parseFloat(m[3]);
  if (s >= 60) return null;
  if (m[1] && min >= 60) return null;
  return h * 3600 + min * 60 + s;
}

/** Tiempo de ffmpeg «HH:MM:SS.cc» a segundos. */
export function parseClock(text: string): number | null {
  const m = /^(-?)(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(text.trim());
  if (!m) return null;
  const v = Number(m[2]) * 3600 + Number(m[3]) * 60 + parseFloat(m[4]);
  return m[1] ? -v : v;
}

/** Segundos a «m:ss», «h:mm:ss» o con décimas si `decimals` > 0. */
export function formatTime(seconds: number | null | undefined, decimals = 0): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const neg = seconds < 0;
  let s = Math.abs(seconds);
  const factor = 10 ** decimals;
  s = Math.round(s * factor) / factor;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s - h * 3600 - m * 60;
  const secText = decimals > 0 ? sec.toFixed(decimals).padStart(decimals + 3, '0') : String(Math.floor(sec)).padStart(2, '0');
  const body = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${secText}` : `${m}:${secText}`;
  return (neg ? '-' : '') + body.replace('.', ',');
}

/** Duración para leer: «3 min 25 s», «1 h 2 min», «12 s». */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h} h ${m} min`;
  return r ? `${m} min ${r} s` : `${m} min`;
}

const nf1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 });

/** Tamaño como lo muestra el Explorador de Windows (1 KB = 1024 bytes). */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${nf0.format(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? nf0.format(v) : nf1.format(v)} ${units[i]}`;
}

export function formatNumber(n: number, decimals = 1): string {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: decimals }).format(n);
}

/** «44100» → «44,1 kHz». */
export function formatRate(hz: number | null | undefined): string {
  if (!hz) return '—';
  return `${formatNumber(hz / 1000, 3)} kHz`;
}

export function formatChannels(n: number | null | undefined): string {
  if (!n) return '—';
  if (n === 1) return 'Mono';
  if (n === 2) return 'Estéreo';
  if (n === 6) return '5.1';
  if (n === 8) return '7.1';
  return `${n} canales`;
}

/** Porcentaje de cambio de tamaño: «−72 %» o «+15 %». */
export function formatChange(from: number, to: number): string {
  if (!from) return '';
  const pct = Math.round(((to - from) / from) * 100);
  if (pct === 0) return '±0 %';
  return `${pct < 0 ? '−' : '+'}${Math.abs(pct)} %`;
}

/** Número de segundos para pasar a ffmpeg (sin notación científica). */
export function ffSeconds(s: number): string {
  return (Math.round(s * 1000) / 1000).toFixed(3);
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** Nombre sin extensión. */
export function baseName(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  return i > 0 ? fileName.slice(0, i) : fileName;
}

/** Extensión en minúsculas, sin punto («» si no tiene). */
export function extension(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  return i > 0 ? fileName.slice(i + 1).toLowerCase() : '';
}

/** Quita los caracteres que Windows no admite en nombres de archivo. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return cleaned || 'audio';
}

let counter = 0;
export function uid(prefix = 'a'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
