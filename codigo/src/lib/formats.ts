/**
 * Catálogo de formatos de salida con lo que admite cada uno (tasas de bits, frecuencias,
 * canales, profundidad, carátula, etiquetas). La interfaz solo ofrece valores válidos y
 * plan.ts ajusta lo que no cuadre antes de llamar a ffmpeg.
 */

export type FormatId =
  | 'mp3'
  | 'm4a'
  | 'aac'
  | 'm4r'
  | 'ogg'
  | 'opus'
  | 'webm'
  | 'flac'
  | 'alac'
  | 'wav'
  | 'aiff'
  | 'wma'
  | 'ac3'
  | 'mp2'
  | 'copy';

/** cbr = constante, vbr = variable (por calidad), abr = media. En Opus: vbr, cbr y abr = variable limitada. */
export type RateMode = 'cbr' | 'vbr' | 'abr';

export type PcmId = 'u8' | 's16' | 's24' | 's32' | 'f32' | 'f64' | 'alaw' | 'mulaw' | 'ima' | 'msadpcm';

export interface PcmDef {
  id: PcmId;
  label: string;
  /** Bits por muestra que ocupa en el archivo. */
  bits: number;
  /** Códec para WAV (little endian). */
  wav: string;
  /** Códec para AIFF (big endian); sin él no se ofrece en AIFF. */
  aiff?: string;
  float?: boolean;
  /** Máximo de canales que admite el códec. */
  maxChannels?: number;
}

export const PCM: PcmDef[] = [
  { id: 's16', label: '16 bits (calidad CD)', bits: 16, wav: 'pcm_s16le', aiff: 'pcm_s16be' },
  { id: 's24', label: '24 bits (estudio)', bits: 24, wav: 'pcm_s24le', aiff: 'pcm_s24be' },
  { id: 's32', label: '32 bits entero', bits: 32, wav: 'pcm_s32le', aiff: 'pcm_s32be' },
  { id: 'f32', label: '32 bits coma flotante', bits: 32, wav: 'pcm_f32le', aiff: 'pcm_f32be', float: true },
  { id: 'f64', label: '64 bits coma flotante', bits: 64, wav: 'pcm_f64le', aiff: 'pcm_f64be', float: true },
  { id: 'u8', label: '8 bits (muy básico)', bits: 8, wav: 'pcm_u8', aiff: 'pcm_s8' },
  { id: 'alaw', label: 'A-law (telefonía europea)', bits: 8, wav: 'pcm_alaw' },
  { id: 'mulaw', label: 'µ-law (telefonía americana)', bits: 8, wav: 'pcm_mulaw' },
  { id: 'ima', label: 'IMA ADPCM (comprimido 4:1)', bits: 4, wav: 'adpcm_ima_wav', maxChannels: 2 },
  { id: 'msadpcm', label: 'Microsoft ADPCM (comprimido 4:1)', bits: 4, wav: 'adpcm_ms', maxChannels: 2 },
];

export function pcmDef(id: PcmId): PcmDef {
  return PCM.find((p) => p.id === id) ?? PCM[0];
}

export interface VbrDef {
  min: number;
  max: number;
  /** true si el número más bajo es mejor calidad (MP3 V0…V9). */
  lowerIsBetter: boolean;
  default: number;
  /** kbps aproximados para estéreo, desde `min` hasta `max`. */
  kbps: number[];
  /** Cómo se llama cada nivel en pantalla. */
  name: (q: number) => string;
}

export interface FormatDef {
  id: FormatId;
  label: string;
  ext: string;
  tagline: string;
  /** Dónde se puede reproducir. */
  compat: string;
  codec: string;
  muxer?: string;
  mime: string;
  kind: 'lossy' | 'lossless' | 'pcm' | 'copy';
  modes: RateMode[];
  modeLabels: Partial<Record<RateMode, string>>;
  bitrates: number[];
  defaultBitrate: number;
  vbr?: VbrDef;
  sampleRates: number[];
  maxChannels: number;
  pcm?: PcmId[];
  bitDepths?: (16 | 24)[];
  cover: boolean;
  tags: boolean;
  /** Las etiquetas van en el flujo de audio (Ogg) y no en el archivo. */
  streamTags?: boolean;
  /** Duración máxima recomendada (tonos de iPhone). */
  maxDuration?: number;
  /** Nivel de compresión del codificador (FLAC 0–8, Opus 0–10, MP3 0–9). */
  encoderLevel?: { min: number; max: number; default: number; label: string; hint: string };
}

export const RATES_ALL = [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000, 176400, 192000];
const RATES_MP3 = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
const RATES_AAC = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000];
const RATES_OPUS = [8000, 12000, 16000, 24000, 48000];
const RATES_VORBIS = [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000, 192000];
const RATES_WMA = [8000, 11025, 16000, 22050, 32000, 44100, 48000];
const RATES_AC3 = [32000, 44100, 48000];
const RATES_MP2 = [16000, 22050, 24000, 32000, 44100, 48000];

const BR_MP3 = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR_AAC = [16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512];
const BR_OPUS = [6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 112, 128, 160, 192, 256, 320, 384, 448, 510];
const BR_VORBIS = [48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 400, 500];
const BR_WMA = [32, 48, 64, 80, 96, 128, 160, 192];
const BR_AC3 = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
const BR_MP2 = [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];

const VBR_MP3: VbrDef = {
  min: 0,
  max: 9,
  lowerIsBetter: true,
  default: 2,
  kbps: [245, 225, 190, 175, 165, 130, 115, 100, 85, 65],
  name: (q) => `V${q}`,
};

const VBR_VORBIS: VbrDef = {
  min: -1,
  max: 10,
  lowerIsBetter: false,
  default: 5,
  kbps: [45, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 500],
  name: (q) => `q${q}`,
};

const OPUS_COMMON = {
  codec: 'libopus',
  kind: 'lossy' as const,
  modes: ['vbr', 'cbr', 'abr'] as RateMode[],
  modeLabels: { vbr: 'Variable', cbr: 'Constante', abr: 'Variable limitada' },
  bitrates: BR_OPUS,
  defaultBitrate: 128,
  sampleRates: RATES_OPUS,
  maxChannels: 8,
  cover: false,
  tags: true,
  // La libopus de ffmpeg.wasm se rompe con complejidad 5 o más y con tramas de 40–60 ms
  // (comprobado: «memory access out of bounds»). Por eso el máximo es 4 y 20 ms.
  encoderLevel: { min: 0, max: 4, default: 4, label: 'Esfuerzo del codificador', hint: '4 = la mejor calidad que admite el motor del navegador' },
};

/** Duraciones de trama de Opus que funcionan en el motor (ms). */
export const OPUS_FRAMES = [2.5, 5, 10, 20];

export const FORMATS: FormatDef[] = [
  {
    id: 'mp3',
    label: 'MP3',
    ext: 'mp3',
    tagline: 'El más compatible',
    compat: 'Se oye en cualquier aparato, coche o programa.',
    codec: 'libmp3lame',
    mime: 'audio/mpeg',
    kind: 'lossy',
    modes: ['cbr', 'vbr', 'abr'],
    modeLabels: { cbr: 'Constante (CBR)', vbr: 'Variable (VBR)', abr: 'Media (ABR)' },
    bitrates: BR_MP3,
    defaultBitrate: 192,
    vbr: VBR_MP3,
    sampleRates: RATES_MP3,
    maxChannels: 2,
    cover: true,
    tags: true,
    encoderLevel: { min: 0, max: 9, default: 2, label: 'Calidad del codificador', hint: '0 = la mejor (más lento), 9 = la más rápida' },
  },
  {
    id: 'm4a',
    label: 'M4A (AAC)',
    ext: 'm4a',
    tagline: 'Mejor que MP3 al mismo tamaño',
    compat: 'iPhone, Android, iTunes, Windows, navegadores.',
    codec: 'aac',
    mime: 'audio/mp4',
    kind: 'lossy',
    modes: ['cbr'],
    modeLabels: { cbr: 'Tasa de bits' },
    bitrates: BR_AAC,
    defaultBitrate: 192,
    sampleRates: RATES_AAC,
    maxChannels: 8,
    cover: true,
    tags: true,
  },
  {
    id: 'opus',
    label: 'Opus',
    ext: 'opus',
    tagline: 'El más eficiente: muy poco peso',
    compat: 'Navegadores, Android, WhatsApp, VLC. No en iTunes antiguos.',
    mime: 'audio/ogg',
    ...OPUS_COMMON,
  },
  {
    id: 'ogg',
    label: 'OGG (Vorbis)',
    ext: 'ogg',
    tagline: 'Libre, buena calidad',
    compat: 'Navegadores, Android, juegos, VLC.',
    codec: 'libvorbis',
    mime: 'audio/ogg',
    kind: 'lossy',
    modes: ['vbr', 'abr'],
    modeLabels: { vbr: 'Variable (calidad)', abr: 'Media (kbps)' },
    bitrates: BR_VORBIS,
    defaultBitrate: 160,
    vbr: VBR_VORBIS,
    sampleRates: RATES_VORBIS,
    maxChannels: 8,
    cover: false,
    tags: true,
    streamTags: true,
  },
  {
    id: 'flac',
    label: 'FLAC',
    ext: 'flac',
    tagline: 'Sin pérdida, ocupa la mitad que WAV',
    compat: 'Android, Windows, VLC, equipos de alta fidelidad.',
    codec: 'flac',
    mime: 'audio/flac',
    kind: 'lossless',
    modes: [],
    modeLabels: {},
    bitrates: [],
    defaultBitrate: 0,
    sampleRates: RATES_ALL,
    maxChannels: 8,
    bitDepths: [16, 24],
    cover: true,
    tags: true,
    encoderLevel: { min: 0, max: 8, default: 5, label: 'Nivel de compresión', hint: 'Mismo sonido siempre; 8 = algo más pequeño y más lento' },
  },
  {
    id: 'wav',
    label: 'WAV',
    ext: 'wav',
    tagline: 'Sin compresión, para editar',
    compat: 'Cualquier programa de edición, Windows, CD.',
    codec: 'pcm_s16le',
    mime: 'audio/wav',
    kind: 'pcm',
    modes: [],
    modeLabels: {},
    bitrates: [],
    defaultBitrate: 0,
    sampleRates: RATES_ALL,
    maxChannels: 8,
    pcm: ['s16', 's24', 's32', 'f32', 'f64', 'u8', 'alaw', 'mulaw', 'ima', 'msadpcm'],
    cover: false,
    tags: true,
  },
  {
    id: 'alac',
    label: 'ALAC (Apple)',
    ext: 'm4a',
    tagline: 'Sin pérdida para iPhone e iTunes',
    compat: 'iPhone, Mac, iTunes, VLC.',
    codec: 'alac',
    mime: 'audio/mp4',
    kind: 'lossless',
    modes: [],
    modeLabels: {},
    bitrates: [],
    defaultBitrate: 0,
    sampleRates: RATES_ALL,
    maxChannels: 8,
    bitDepths: [16, 24],
    cover: true,
    tags: true,
  },
  {
    id: 'aiff',
    label: 'AIFF',
    ext: 'aiff',
    tagline: 'Sin compresión, estilo Apple',
    compat: 'Mac, Logic, GarageBand, programas de edición.',
    codec: 'pcm_s16be',
    mime: 'audio/aiff',
    kind: 'pcm',
    modes: [],
    modeLabels: {},
    bitrates: [],
    defaultBitrate: 0,
    sampleRates: RATES_ALL,
    maxChannels: 8,
    pcm: ['s16', 's24', 's32', 'f32', 'f64', 'u8'],
    cover: true,
    tags: true,
  },
  {
    id: 'webm',
    label: 'WebM (Opus)',
    ext: 'webm',
    tagline: 'Opus para páginas web',
    compat: 'Navegadores (Chrome, Edge, Firefox), Android.',
    mime: 'audio/webm',
    muxer: 'webm',
    ...OPUS_COMMON,
  },
  {
    id: 'aac',
    label: 'AAC (.aac)',
    ext: 'aac',
    tagline: 'AAC suelto, para radios y aparatos',
    compat: 'Radios por internet, coches, reproductores.',
    codec: 'aac',
    muxer: 'adts',
    mime: 'audio/aac',
    kind: 'lossy',
    modes: ['cbr'],
    modeLabels: { cbr: 'Tasa de bits' },
    bitrates: BR_AAC,
    defaultBitrate: 192,
    sampleRates: RATES_AAC,
    maxChannels: 8,
    cover: false,
    tags: false,
  },
  {
    id: 'm4r',
    label: 'M4R (tono iPhone)',
    ext: 'm4r',
    tagline: 'Tono de llamada para iPhone',
    compat: 'iPhone (máximo 40 segundos).',
    codec: 'aac',
    muxer: 'ipod',
    mime: 'audio/mp4',
    kind: 'lossy',
    modes: ['cbr'],
    modeLabels: { cbr: 'Tasa de bits' },
    bitrates: BR_AAC,
    defaultBitrate: 256,
    sampleRates: RATES_AAC,
    maxChannels: 2,
    cover: false,
    tags: true,
    maxDuration: 40,
  },
  {
    id: 'wma',
    label: 'WMA',
    ext: 'wma',
    tagline: 'Windows Media antiguo',
    compat: 'Windows Media Player y aparatos antiguos.',
    codec: 'wmav2',
    muxer: 'asf',
    mime: 'audio/x-ms-wma',
    kind: 'lossy',
    modes: ['cbr'],
    modeLabels: { cbr: 'Tasa de bits' },
    bitrates: BR_WMA,
    defaultBitrate: 128,
    sampleRates: RATES_WMA,
    maxChannels: 2,
    cover: false,
    tags: true,
  },
  {
    id: 'ac3',
    label: 'AC3 (Dolby)',
    ext: 'ac3',
    tagline: 'Dolby Digital, hasta 5.1',
    compat: 'Cine en casa, DVD, televisores.',
    codec: 'ac3',
    mime: 'audio/ac3',
    kind: 'lossy',
    modes: ['cbr'],
    modeLabels: { cbr: 'Tasa de bits' },
    bitrates: BR_AC3,
    defaultBitrate: 192,
    sampleRates: RATES_AC3,
    maxChannels: 6,
    cover: false,
    tags: false,
  },
  {
    id: 'mp2',
    label: 'MP2',
    ext: 'mp2',
    tagline: 'Radio y televisión (DAB, DVB)',
    compat: 'Emisoras, sistemas de radio, vídeo antiguo.',
    codec: 'mp2',
    mime: 'audio/mpeg',
    kind: 'lossy',
    modes: ['cbr'],
    modeLabels: { cbr: 'Tasa de bits' },
    bitrates: BR_MP2,
    defaultBitrate: 192,
    sampleRates: RATES_MP2,
    maxChannels: 2,
    cover: false,
    tags: false,
  },
  {
    id: 'copy',
    label: 'Sin recodificar',
    ext: '',
    tagline: 'Recortar o cambiar etiquetas sin perder nada',
    compat: 'Mismo formato que el original; no se toca el sonido.',
    codec: 'copy',
    mime: 'application/octet-stream',
    kind: 'copy',
    modes: [],
    modeLabels: {},
    bitrates: [],
    defaultBitrate: 0,
    sampleRates: [],
    maxChannels: 8,
    cover: true,
    tags: true,
  },
];

export function getFormat(id: FormatId): FormatDef {
  return FORMATS.find((f) => f.id === id) ?? FORMATS[0];
}

/**
 * Extensión y formato que corresponden al códec original cuando no se recodifica.
 * Devuelve también si ese contenedor admite carátula.
 */
export function copyTarget(codec: string): { ext: string; mime: string; cover: boolean; streamTags?: boolean } {
  if (codec === 'mp3') return { ext: 'mp3', mime: 'audio/mpeg', cover: true };
  if (codec === 'aac' || codec === 'alac') return { ext: 'm4a', mime: 'audio/mp4', cover: true };
  if (codec === 'vorbis') return { ext: 'ogg', mime: 'audio/ogg', cover: false, streamTags: true };
  if (codec === 'opus') return { ext: 'opus', mime: 'audio/ogg', cover: false, streamTags: true };
  if (codec === 'flac') return { ext: 'flac', mime: 'audio/flac', cover: true };
  if (/^pcm_.*be$/.test(codec) || codec === 'pcm_s8') return { ext: 'aiff', mime: 'audio/aiff', cover: false };
  if (codec.startsWith('pcm_') || codec.startsWith('adpcm_')) return { ext: 'wav', mime: 'audio/wav', cover: false };
  if (codec.startsWith('wma')) return { ext: 'wma', mime: 'audio/x-ms-wma', cover: false };
  if (codec === 'ac3') return { ext: 'ac3', mime: 'audio/ac3', cover: false };
  if (codec === 'eac3') return { ext: 'eac3', mime: 'audio/eac3', cover: false };
  if (codec === 'mp2') return { ext: 'mp2', mime: 'audio/mpeg', cover: false };
  if (codec === 'amr_nb' || codec === 'amr_wb') return { ext: 'amr', mime: 'audio/amr', cover: false };
  return { ext: 'mka', mime: 'audio/x-matroska', cover: true };
}

/** Frecuencia permitida más cercana (en empate, la más alta). */
export function nearestRate(wanted: number, allowed: number[]): number {
  if (!allowed.length || allowed.includes(wanted)) return wanted;
  let best = allowed[0];
  for (const r of allowed) {
    const d = Math.abs(r - wanted);
    const bd = Math.abs(best - wanted);
    if (d < bd || (d === bd && r > best)) best = r;
  }
  return best;
}

/** Tasa de bits permitida más cercana por abajo (o la mínima). */
export function floorBitrate(wanted: number, allowed: number[]): number {
  let best = allowed[0];
  for (const b of allowed) if (b <= wanted) best = b;
  return best;
}

/** Tasa de bits permitida más cercana. */
export function nearestBitrate(wanted: number, allowed: number[]): number {
  let best = allowed[0];
  for (const b of allowed) if (Math.abs(b - wanted) < Math.abs(best - wanted)) best = b;
  return best;
}

/** Etiqueta de una frecuencia para las listas. */
export function rateLabel(hz: number): string {
  const k = hz / 1000;
  const text = Number.isInteger(k) ? String(k) : String(k).replace('.', ',');
  const notes: Record<number, string> = {
    8000: 'teléfono',
    16000: 'voz',
    22050: 'radio AM',
    32000: 'radio FM',
    44100: 'CD',
    48000: 'vídeo',
    96000: 'alta resolución',
    192000: 'alta resolución',
  };
  return `${text} kHz${notes[hz] ? ` · ${notes[hz]}` : ''}`;
}
