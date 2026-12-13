import { getFormat, nearestBitrate, OPUS_FRAMES, type FormatId, type PcmId, type RateMode } from './formats';

export type ChannelMode = 'original' | 'mono' | 'stereo' | 'left' | 'right' | 'swap';
export type Normalize = 'off' | 'peak' | 'loudness';
export type OpusApp = 'audio' | 'voip' | 'lowdelay';

export const TAG_KEYS = ['title', 'artist', 'album', 'album_artist', 'date', 'track', 'genre', 'composer', 'comment'] as const;
export type TagKey = (typeof TAG_KEYS)[number];
export type Tags = Partial<Record<TagKey, string>>;

export const TAG_LABELS: Record<TagKey, string> = {
  title: 'Título',
  artist: 'Artista',
  album: 'Álbum',
  album_artist: 'Artista del álbum',
  date: 'Año',
  track: 'Pista',
  genre: 'Género',
  composer: 'Compositor',
  comment: 'Comentario',
};

/** Todos los ajustes de una conversión. Lo que se aplica a cada archivo por separado va en FileOverrides. */
export interface Settings {
  format: FormatId;
  mode: RateMode;
  /** kbps (CBR, ABR, Opus, AAC, WMA…). */
  bitrate: number;
  /** Calidad VBR: MP3 0–9 (0 mejor), Vorbis −1–10 (10 mejor). */
  vbrQuality: number;
  /** Hz; 0 = la del original. */
  sampleRate: number;
  channels: ChannelMode;
  /** WAV / AIFF. */
  pcm: PcmId;
  /** FLAC / ALAC: 0 = como el original. */
  bitDepth: 0 | 16 | 24;
  /** Nivel del codificador (FLAC 0–8, Opus 0–10, MP3 0–9); −1 = el de cada formato. */
  encoderLevel: number;
  jointStereo: boolean;
  opusApplication: OpusApp;
  /** Milisegundos por trama de Opus. */
  opusFrame: number;

  // Edición del sonido
  fadeIn: number;
  fadeOut: number;
  volumeDb: number;
  normalize: Normalize;
  /** dBFS de pico máximo al normalizar por pico. */
  peakTarget: number;
  /** LUFS al normalizar por sonoridad. */
  loudnessTarget: number;
  truePeak: number;
  speed: number;
  /** Semitonos. */
  pitch: number;
  silenceStart: boolean;
  silenceEnd: boolean;
  silenceMiddle: boolean;
  /** dB por debajo de los cuales se considera silencio. */
  silenceThreshold: number;
  /** Segundos mínimos de silencio en medio para quitarlo. */
  silenceMinDuration: number;
  highpass: number;
  lowpass: number;
  /** 0 = no, 1 suave, 2 medio, 3 fuerte. */
  denoise: 0 | 1 | 2 | 3;
  /** Compresor de dinámica: 0 = no, 1 suave, 2 fuerte. */
  dynamics: 0 | 1 | 2;

  // Etiquetas y nombre
  keepTags: boolean;
  keepCover: boolean;
  /** Etiquetas que se escriben en todos los archivos (vacío = no se toca). */
  tags: Tags;
  /** Plantilla del nombre: {nombre}, {formato}, {calidad}, {n}. */
  nameTemplate: string;
}

export const DEFAULT_SETTINGS: Settings = {
  format: 'mp3',
  mode: 'cbr',
  bitrate: 192,
  vbrQuality: 2,
  sampleRate: 0,
  channels: 'original',
  pcm: 's16',
  bitDepth: 0,
  encoderLevel: -1,
  jointStereo: true,
  opusApplication: 'audio',
  opusFrame: 20,

  fadeIn: 0,
  fadeOut: 0,
  volumeDb: 0,
  normalize: 'off',
  peakTarget: -1,
  loudnessTarget: -16,
  truePeak: -1.5,
  speed: 1,
  pitch: 0,
  silenceStart: false,
  silenceEnd: false,
  silenceMiddle: false,
  silenceThreshold: -50,
  silenceMinDuration: 1,
  highpass: 0,
  lowpass: 0,
  denoise: 0,
  dynamics: 0,

  keepTags: true,
  keepCover: true,
  tags: {},
  nameTemplate: '{nombre}',
};

/** Lo que se puede ajustar en cada archivo por separado. */
export interface FileOverrides {
  trimStart?: number;
  trimEnd?: number;
  /** Pista de audio (si el archivo tiene varias). */
  track?: number;
  tags?: Tags;
}

/** Deja los ajustes coherentes con el formato elegido (modo, tasa de bits, frecuencia, PCM). */
export function normalizeSettings(input: Partial<Settings>): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, ...input, tags: { ...(input.tags ?? {}) } };
  const f = getFormat(s.format);
  if (f.modes.length && !f.modes.includes(s.mode)) s.mode = f.modes[0];
  if (f.bitrates.length && !f.bitrates.includes(s.bitrate)) s.bitrate = nearestBitrate(s.bitrate || f.defaultBitrate, f.bitrates);
  if (f.vbr) {
    if (s.vbrQuality < f.vbr.min || s.vbrQuality > f.vbr.max || !Number.isInteger(s.vbrQuality)) s.vbrQuality = f.vbr.default;
  }
  if (s.sampleRate && f.sampleRates.length && !f.sampleRates.includes(s.sampleRate)) s.sampleRate = 0;
  if (f.pcm && !f.pcm.includes(s.pcm)) s.pcm = f.pcm[0];
  if (f.encoderLevel && s.encoderLevel !== -1 && (s.encoderLevel < f.encoderLevel.min || s.encoderLevel > f.encoderLevel.max)) {
    s.encoderLevel = -1;
  }
  if (!f.encoderLevel) s.encoderLevel = -1;
  if (!OPUS_FRAMES.includes(s.opusFrame)) s.opusFrame = 20;
  s.speed = Number.isFinite(s.speed) && s.speed > 0 ? Math.min(4, Math.max(0.25, s.speed)) : 1;
  s.pitch = Math.round(Math.min(12, Math.max(-12, s.pitch || 0)));
  s.fadeIn = Math.max(0, s.fadeIn || 0);
  s.fadeOut = Math.max(0, s.fadeOut || 0);
  return s;
}

/** Cambia de formato llevando la calidad a algo equivalente en el nuevo. */
export function switchFormat(s: Settings, format: FormatId): Settings {
  if (format === s.format) return s;
  const f = getFormat(format);
  const next: Partial<Settings> = { ...s, format };
  if (f.bitrates.length) {
    next.bitrate = f.bitrates.includes(s.bitrate) && getFormat(s.format).bitrates.length ? s.bitrate : f.defaultBitrate;
  }
  if (f.vbr) next.vbrQuality = f.vbr.default;
  if (f.modes.length) next.mode = f.modes.includes(s.mode) ? s.mode : f.modes[0];
  next.encoderLevel = -1;
  return normalizeSettings(next);
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: Partial<Settings>;
  builtIn?: boolean;
}

/** Ajustes de edición a cero: los perfiles empiezan desde aquí. */
const CLEAN: Partial<Settings> = {
  sampleRate: 0,
  channels: 'original',
  fadeIn: 0,
  fadeOut: 0,
  volumeDb: 0,
  normalize: 'off',
  speed: 1,
  pitch: 0,
  silenceStart: false,
  silenceEnd: false,
  silenceMiddle: false,
  highpass: 0,
  lowpass: 0,
  denoise: 0,
  dynamics: 0,
  encoderLevel: -1,
};

export const BUILT_IN_PRESETS: Preset[] = [
  {
    id: 'mp3-320',
    name: 'MP3 máxima calidad',
    description: 'MP3 a 320 kbps constantes',
    settings: { ...CLEAN, format: 'mp3', mode: 'cbr', bitrate: 320 },
  },
  {
    id: 'mp3-192',
    name: 'MP3 estándar',
    description: 'MP3 a 192 kbps: buen sonido y tamaño',
    settings: { ...CLEAN, format: 'mp3', mode: 'cbr', bitrate: 192 },
  },
  {
    id: 'mp3-v0',
    name: 'MP3 variable V0',
    description: 'La mejor calidad variable de MP3 (≈245 kbps)',
    settings: { ...CLEAN, format: 'mp3', mode: 'vbr', vbrQuality: 0 },
  },
  {
    id: 'm4a-256',
    name: 'M4A como iTunes',
    description: 'AAC a 256 kbps, 44,1 kHz',
    settings: { ...CLEAN, format: 'm4a', mode: 'cbr', bitrate: 256, sampleRate: 44100 },
  },
  {
    id: 'opus-128',
    name: 'Opus música',
    description: 'Opus a 128 kbps: suena como un MP3 de 256',
    settings: { ...CLEAN, format: 'opus', mode: 'vbr', bitrate: 128, opusApplication: 'audio' },
  },
  {
    id: 'podcast',
    name: 'Podcast / voz',
    description: 'MP3 mono 64 kbps, volumen −16 LUFS y sin graves molestos',
    settings: {
      ...CLEAN,
      format: 'mp3',
      mode: 'cbr',
      bitrate: 64,
      sampleRate: 44100,
      channels: 'mono',
      normalize: 'loudness',
      loudnessTarget: -16,
      truePeak: -1.5,
      highpass: 80,
    },
  },
  {
    id: 'whatsapp',
    name: 'Nota de voz (WhatsApp)',
    description: 'Opus mono 32 kbps a 16 kHz, como las notas de voz',
    settings: {
      ...CLEAN,
      format: 'opus',
      mode: 'vbr',
      bitrate: 32,
      sampleRate: 16000,
      channels: 'mono',
      opusApplication: 'voip',
      normalize: 'loudness',
      loudnessTarget: -18,
      truePeak: -1.5,
    },
  },
  {
    id: 'audiolibro',
    name: 'Audiolibro',
    description: 'M4A mono 64 kbps con volumen igualado',
    settings: {
      ...CLEAN,
      format: 'm4a',
      mode: 'cbr',
      bitrate: 64,
      sampleRate: 44100,
      channels: 'mono',
      normalize: 'loudness',
      loudnessTarget: -18,
      truePeak: -1.5,
    },
  },
  {
    id: 'cd',
    name: 'Calidad CD',
    description: 'WAV 16 bits, 44,1 kHz, estéreo',
    settings: { ...CLEAN, format: 'wav', pcm: 's16', sampleRate: 44100, channels: 'stereo' },
  },
  {
    id: 'estudio',
    name: 'Estudio',
    description: 'WAV 24 bits, 48 kHz para editar',
    settings: { ...CLEAN, format: 'wav', pcm: 's24', sampleRate: 48000 },
  },
  {
    id: 'flac',
    name: 'Archivo sin pérdida',
    description: 'FLAC nivel 8: el mismo sonido en menos espacio',
    settings: { ...CLEAN, format: 'flac', encoderLevel: 8, bitDepth: 0 },
  },
  {
    id: 'tono',
    name: 'Tono de iPhone',
    description: 'M4R de hasta 40 s con fundido al final',
    settings: { ...CLEAN, format: 'm4r', mode: 'cbr', bitrate: 256, fadeOut: 2 },
  },
  {
    id: 'centralita',
    name: 'Centralita telefónica',
    description: 'WAV A-law 8 kHz mono para contestadores',
    settings: { ...CLEAN, format: 'wav', pcm: 'alaw', sampleRate: 8000, channels: 'mono', normalize: 'peak', peakTarget: -1 },
  },
];

/** Aplica un perfil sin tocar las etiquetas ni la plantilla de nombre. */
export function applyPreset(current: Settings, preset: Preset): Settings {
  return normalizeSettings({
    ...DEFAULT_SETTINGS,
    ...preset.settings,
    keepTags: current.keepTags,
    keepCover: current.keepCover,
    tags: current.tags,
    nameTemplate: current.nameTemplate,
  });
}

/** Ajustes que se guardan en un perfil propio (sin etiquetas ni plantilla). */
export function presetFromSettings(s: Settings): Partial<Settings> {
  const { tags: _tags, nameTemplate: _name, keepTags: _kt, keepCover: _kc, ...rest } = s;
  return rest;
}
