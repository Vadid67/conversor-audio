/**
 * Modo «Comprimir»: elige formato y calidad de cada archivo para que pese menos,
 * según el nivel, el tipo de contenido (música o voz) o un tamaño objetivo.
 */
import { floorBitrate, getFormat, type FormatId } from './formats';
import { isLossy } from './plan';
import type { MediaInfo } from './probe';
import { normalizeSettings, type Settings } from './settings';

export type CompressFormat = 'auto' | 'mp3' | 'm4a' | 'opus' | 'ogg' | 'flac';
export type CompressTarget = 'level' | 'size' | 'percent';

export interface CompressOptions {
  /** 1 = casi sin pérdida audible … 5 = lo más pequeño. */
  level: 1 | 2 | 3 | 4 | 5;
  content: 'music' | 'voice';
  target: CompressTarget;
  /** MB por archivo en el modo «size». */
  targetMB: number;
  /** Porcentaje del tamaño original en el modo «percent». */
  percent: number;
  format: CompressFormat;
  /** Pasar a mono también la música. */
  forceMono: boolean;
}

export const DEFAULT_COMPRESS: CompressOptions = {
  level: 3,
  content: 'music',
  target: 'level',
  targetMB: 5,
  percent: 50,
  format: 'auto',
  forceMono: false,
};

export const LEVEL_NAMES: Record<number, { name: string; hint: string }> = {
  1: { name: 'Máxima calidad', hint: 'No se nota la diferencia' },
  2: { name: 'Alta', hint: 'Muy buena calidad' },
  3: { name: 'Equilibrada', hint: 'Lo recomendable' },
  4: { name: 'Reducida', hint: 'Se nota en buenos altavoces' },
  5: { name: 'Mínima', hint: 'Lo más pequeño posible' },
};

/** kbps por nivel (1…5) y formato. */
const TABLE: Record<'music' | 'voice', Record<'mp3' | 'm4a' | 'opus' | 'ogg', number[]>> = {
  music: {
    mp3: [256, 192, 160, 128, 96],
    m4a: [256, 192, 128, 96, 64],
    opus: [192, 128, 96, 64, 48],
    ogg: [256, 192, 128, 96, 64],
  },
  voice: {
    mp3: [128, 96, 64, 48, 32],
    m4a: [128, 96, 64, 48, 32],
    opus: [64, 48, 32, 24, 16],
    ogg: [128, 96, 64, 48, 48],
  },
};

/** Frecuencia para voz a niveles bajos (lo que no se oye en la voz no se guarda). */
const VOICE_RATE: Record<'mp3' | 'm4a' | 'opus' | 'ogg', number[]> = {
  mp3: [44100, 44100, 32000, 22050, 22050],
  m4a: [44100, 44100, 32000, 24000, 22050],
  opus: [48000, 48000, 24000, 16000, 16000],
  ogg: [44100, 44100, 32000, 22050, 22050],
};

/** Formato con pérdida que corresponde al original en el modo automático. */
export function autoFormat(info: MediaInfo, track = 0): 'mp3' | 'm4a' | 'opus' | 'ogg' {
  const codec = info.audio[track]?.codec ?? '';
  if (codec === 'opus') return 'opus';
  if (codec === 'vorbis') return 'ogg';
  if (codec === 'aac' || codec === 'alac') return 'm4a';
  return 'mp3';
}

export interface CompressChoice {
  settings: Settings;
  /** Explicación corta de lo elegido («MP3 128 kbps mono»). */
  summary: string;
  /** Avisos: ya estaba comprimido, no se llega al tamaño pedido… */
  notes: string[];
}

/**
 * Ajustes de compresión para un archivo. `base` aporta lo que no decide la compresión
 * (etiquetas, carátula, nombre).
 */
export function compressSettings(
  base: Settings,
  info: MediaInfo,
  fileSize: number,
  opts: CompressOptions,
  track = 0,
): CompressChoice {
  const notes: string[] = [];
  const stream = info.audio[track];
  const srcCodec = stream?.codec ?? '';
  const srcBitrate = stream?.bitrate ?? info.bitrate ?? null;
  const duration = info.duration ?? stream?.duration ?? null;
  const voice = opts.content === 'voice';
  const keep = {
    keepTags: base.keepTags,
    keepCover: base.keepCover,
    tags: base.tags,
    nameTemplate: base.nameTemplate,
  };

  if (opts.format === 'flac') {
    if (isLossy(srcCodec)) notes.push(`El original es ${srcCodec.toUpperCase()}: en FLAC ocupará más, no menos.`);
    const settings = normalizeSettings({ ...keep, format: 'flac', encoderLevel: 8, bitDepth: 0, channels: voice || opts.forceMono ? 'mono' : 'original' });
    return { settings, summary: 'FLAC sin pérdida, nivel 8', notes };
  }

  const fmt: FormatId = opts.format === 'auto' ? autoFormat(info, track) : opts.format;
  const key = fmt as 'mp3' | 'm4a' | 'opus' | 'ogg';
  const def = getFormat(fmt);
  const mono = voice || opts.forceMono || (stream?.channels ?? 2) === 1;
  const ch = mono ? 1 : Math.min(2, stream?.channels ?? 2);
  let kbps = TABLE[opts.content][key][opts.level - 1];
  let sampleRate = voice ? VOICE_RATE[key][opts.level - 1] : 0;

  if (opts.target !== 'level' && duration) {
    const targetBytes = opts.target === 'size' ? opts.targetMB * 1024 * 1024 : (fileSize * opts.percent) / 100;
    const wanted = (targetBytes * 8) / duration / 1000 / 1.02; // margen para cabeceras
    kbps = floorBitrate(wanted, def.bitrates);
    if (kbps > wanted + 0.5) notes.push(`No se puede llegar a ese tamaño: el mínimo de ${def.label} es ${kbps} kbps.`);
    const ceiling = TABLE[opts.content][key][0];
    if (kbps > ceiling) kbps = floorBitrate(ceiling, def.bitrates);
    // Con tasas muy bajas conviene bajar la frecuencia.
    if (!sampleRate && kbps <= 48) sampleRate = key === 'opus' ? (kbps <= 24 ? 16000 : 24000) : kbps <= 32 ? 22050 : 32000;
  } else if (opts.target !== 'level') {
    notes.push('No se sabe cuánto dura: se usa el nivel elegido.');
  }

  // Mono: con la mitad de canales basta algo menos de tasa.
  if (ch === 1 && !voice && opts.target === 'level') kbps = floorBitrate(Math.round(kbps * 0.6), def.bitrates);

  // No subir la tasa de un archivo que ya está comprimido en el mismo tipo de códec.
  const sameFamily =
    (srcCodec === 'mp3' && key === 'mp3') ||
    (srcCodec === 'aac' && key === 'm4a') ||
    (srcCodec === 'opus' && key === 'opus') ||
    (srcCodec === 'vorbis' && key === 'ogg');
  if (srcBitrate && isLossy(srcCodec)) {
    const limit = sameFamily ? srcBitrate * 0.9 : srcBitrate * 1.1;
    if (kbps >= limit) {
      const lowered = floorBitrate(Math.max(def.bitrates[0], limit * (sameFamily ? 0.8 : 0.6)), def.bitrates);
      if (lowered < kbps) kbps = lowered;
      notes.push(`Ya estaba comprimido a ${srcBitrate} kbps: se baja a ${kbps} kbps y la reducción será pequeña.`);
    }
  }

  const settings = normalizeSettings({
    ...keep,
    format: fmt,
    mode: fmt === 'ogg' ? 'abr' : fmt === 'opus' ? 'vbr' : 'cbr',
    bitrate: kbps,
    sampleRate,
    channels: mono ? 'mono' : 'original',
    opusApplication: voice ? 'voip' : 'audio',
    highpass: voice ? 70 : 0,
  });
  const parts = [def.label, `${kbps} kbps`, mono ? 'mono' : 'estéreo'];
  if (sampleRate) parts.push(`${sampleRate / 1000} kHz`.replace('.', ','));
  return { settings, summary: parts.join(' · '), notes };
}
