/**
 * Lectura de la información de un archivo (salida JSON de ffprobe) y de los análisis
 * previos (silencios, picos, sonoridad) que imprime ffmpeg en su registro.
 */
import { parseClock } from './util';

export interface AudioStream {
  /** Índice dentro de las pistas de audio (0:a:N). */
  index: number;
  codec: string;
  codecLong: string;
  profile?: string;
  sampleRate: number | null;
  channels: number | null;
  layout: string;
  sampleFmt: string;
  /** Bits reales por muestra si se conocen (16, 24…). Null en formatos con pérdida. */
  bitDepth: number | null;
  bitrate: number | null;
  duration: number | null;
  language?: string;
  title?: string;
  tags: Record<string, string>;
}

export interface MediaInfo {
  container: string;
  containerLong: string;
  duration: number | null;
  /** kbps totales. */
  bitrate: number | null;
  audio: AudioStream[];
  /** Índice (entre las pistas de vídeo) de la carátula, si la hay. */
  coverIndex: number | null;
  hasVideo: boolean;
  tags: Record<string, string>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;

function num(v: unknown): number | null {
  if (v == null || v === '' || v === 'N/A') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function lowerKeys(tags: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (tags && typeof tags === 'object') {
    for (const [k, v] of Object.entries(tags as Json)) {
      if (typeof v === 'string' || typeof v === 'number') out[k.toLowerCase()] = String(v);
    }
  }
  return out;
}

function bitDepthOf(s: Json): number | null {
  const raw = num(s.bits_per_raw_sample);
  if (raw) return raw;
  const codec: string = s.codec_name ?? '';
  const pcm = /^pcm_[suf](\d+)/.exec(codec);
  if (pcm) return Number(pcm[1]);
  if (codec === 'pcm_alaw' || codec === 'pcm_mulaw') return 8;
  const lossless = ['flac', 'alac', 'wavpack', 'ape', 'tta', 'mlp', 'truehd'].includes(codec);
  if (lossless) {
    const fmt: string = s.sample_fmt ?? '';
    if (fmt.startsWith('s16')) return 16;
    if (fmt.startsWith('s32')) return 24;
    if (fmt.startsWith('u8')) return 8;
  }
  return null;
}

/** Cuenta los canales de una disposición si ffprobe no da el número. */
export function channelsOfLayout(layout: string): number | null {
  const known: Record<string, number> = {
    mono: 1,
    stereo: 2,
    '2.1': 3,
    '3.0': 3,
    'quad': 4,
    '4.0': 4,
    '4.1': 5,
    '5.0': 5,
    '5.1': 6,
    '6.0': 6,
    '6.1': 7,
    '7.0': 7,
    '7.1': 8,
    downmix: 2,
  };
  const base = layout.replace(/\(.*\)/, '').trim();
  if (known[base]) return known[base];
  const m = /(\d+) channels?/.exec(layout);
  return m ? Number(m[1]) : null;
}

/** Interpreta el JSON de `ffprobe -show_format -show_streams`. Null si no hay audio. */
export function parseProbeJson(text: string): MediaInfo | null {
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const streams: Json[] = Array.isArray(data.streams) ? data.streams : [];
  const format: Json = data.format ?? {};
  const audio: AudioStream[] = [];
  let coverIndex: number | null = null;
  let hasVideo = false;
  let videoCount = 0;
  for (const s of streams) {
    if (s.codec_type === 'audio') {
      const tags = lowerKeys(s.tags);
      const layout: string = s.channel_layout ?? '';
      audio.push({
        index: audio.length,
        codec: s.codec_name ?? 'desconocido',
        codecLong: s.codec_long_name ?? s.codec_name ?? '',
        profile: s.profile,
        sampleRate: num(s.sample_rate),
        channels: num(s.channels) ?? channelsOfLayout(layout),
        layout,
        sampleFmt: s.sample_fmt ?? '',
        bitDepth: bitDepthOf(s),
        bitrate: num(s.bit_rate) != null ? Math.round(num(s.bit_rate)! / 1000) : null,
        duration: num(s.duration),
        language: tags.language && tags.language !== 'und' ? tags.language : undefined,
        title: tags.title || tags.handler_name || undefined,
        tags,
      });
    } else if (s.codec_type === 'video') {
      if (s.disposition?.attached_pic === 1 && coverIndex == null) coverIndex = videoCount;
      else if (s.disposition?.attached_pic !== 1) hasVideo = true;
      videoCount++;
    }
  }
  if (!audio.length) return null;
  const duration = num(format.duration) ?? audio[0].duration;
  const bitrate = num(format.bit_rate);
  return {
    container: format.format_name ?? '',
    containerLong: format.format_long_name ?? '',
    duration,
    bitrate: bitrate != null ? Math.round(bitrate / 1000) : audio[0].bitrate,
    audio,
    coverIndex,
    hasVideo,
    tags: lowerKeys(format.tags),
  };
}

/** Etiquetas del archivo; en Ogg/Opus están en la pista de audio y no en el archivo. */
export function effectiveTags(info: MediaInfo, track = 0): Record<string, string> {
  const stream = info.audio[track]?.tags ?? {};
  const useful = (t: Record<string, string>) =>
    Object.keys(t).some((k) => !['encoder', 'language', 'handler_name', 'vendor_id', 'major_brand', 'minor_version', 'compatible_brands', 'creation_time'].includes(k));
  if (useful(info.tags)) return info.tags;
  if (useful(stream)) return stream;
  return info.tags;
}

/** Normaliza etiquetas con nombres de otros formatos (ID3, Vorbis…) a las nuestras. */
export function readTag(tags: Record<string, string>, key: string): string {
  const aliases: Record<string, string[]> = {
    title: ['title'],
    artist: ['artist', 'author'],
    album: ['album'],
    album_artist: ['album_artist', 'albumartist', 'album artist'],
    date: ['date', 'year', 'tdrc', 'tyer'],
    track: ['track', 'tracknumber'],
    genre: ['genre'],
    composer: ['composer'],
    comment: ['comment', 'description'],
  };
  for (const k of aliases[key] ?? [key]) if (tags[k]) return tags[k];
  return '';
}

// ---------- Análisis previos ----------

export interface SilenceEvent {
  start: number;
  end: number | null;
}

/** Lee los silencios que imprime `silencedetect`. */
export function parseSilences(lines: string[]): SilenceEvent[] {
  const out: SilenceEvent[] = [];
  for (const line of lines) {
    const s = /silence_start: (-?[\d.]+(?:e-?\d+)?)/.exec(line);
    if (s) {
      out.push({ start: Math.max(0, parseFloat(s[1])), end: null });
      continue;
    }
    const e = /silence_end: (-?[\d.]+(?:e-?\d+)?)/.exec(line);
    if (e && out.length && out[out.length - 1].end == null) out[out.length - 1].end = parseFloat(e[1]);
  }
  return out;
}

/**
 * A partir de los silencios del tramo, cuánto sobra al principio y dónde empieza el silencio final.
 * `duration` es la duración del tramo analizado. Si todo es silencio devuelve `allSilent`.
 */
export function edgeSilence(
  events: SilenceEvent[],
  duration: number | null,
): { lead: number; trailStart: number | null; allSilent: boolean } {
  let lead = 0;
  let trailStart: number | null = null;
  if (!events.length) return { lead, trailStart, allSilent: false };
  const first = events[0];
  const last = events[events.length - 1];
  const reachesEnd = (ev: SilenceEvent) => ev.end == null || (duration != null && ev.end >= duration - 0.05);
  if (first.start <= 0.02 && reachesEnd(first)) return { lead: 0, trailStart: null, allSilent: true };
  if (first.start <= 0.02 && first.end != null) lead = first.end;
  if (reachesEnd(last) && last.start > lead) trailStart = last.start;
  return { lead, trailStart, allSilent: false };
}

/** Pico máximo en dB que imprime `volumedetect`. */
export function parseMaxVolume(lines: string[]): number | null {
  for (const line of lines) {
    const m = /max_volume: (-?[\d.]+|-inf) dB/.exec(line);
    if (m) return m[1] === '-inf' ? null : parseFloat(m[1]);
  }
  return null;
}

export interface LoudnessMeasure {
  input_i: number;
  input_tp: number;
  input_lra: number;
  input_thresh: number;
  target_offset: number;
}

/** Medidas del primer paso de `loudnorm` (bloque JSON en el registro). */
export function parseLoudnorm(lines: string[]): LoudnessMeasure | null {
  const blocks = lines.join('\n').match(/\{[^{}]*"input_i"[^{}]*\}/g);
  if (!blocks) return null;
  try {
    const raw = JSON.parse(blocks[blocks.length - 1]) as Record<string, string>;
    const keys = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'] as const;
    const out = {} as LoudnessMeasure;
    for (const k of keys) {
      const v = parseFloat(raw[k]);
      if (!Number.isFinite(v)) return null;
      out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

/** Segundos procesados según la línea de estado de ffmpeg («… time=00:01:02.50 …»). */
export function parseProgressTime(line: string): number | null {
  const m = /time=\s*(-?\d+:\d{2}:\d{2}(?:\.\d+)?)/.exec(line);
  return m ? parseClock(m[1]) : null;
}

/** Busca en el registro la explicación más útil de un error de ffmpeg. */
export function explainError(lines: string[]): string {
  const text = lines.join('\n');
  const known: [RegExp, string][] = [
    [/Invalid data found when processing input/i, 'El archivo no es un audio válido o está dañado.'],
    [/does not contain any stream|Output file .* does not contain any stream/i, 'El archivo no tiene sonido.'],
    [/Stream map '.*' matches no streams/i, 'No se encontró la pista de audio elegida.'],
    [/Specified sample rate .* not supported|sample rate .* not supported/i, 'El formato elegido no admite esa frecuencia de muestreo.'],
    [/bitrate .* not (allowed|supported)|Invalid bit ?rate|bit_rate.*too (low|high)/i, 'El formato elegido no admite esa tasa de bits con esta frecuencia o estos canales.'],
    [/channel layout .* not supported|Unsupported channel layout|Invalid number of channels/i, 'El formato elegido no admite ese número de canales.'],
    [/Cannot allocate memory|Out of memory|memory access out of bounds/i, 'Archivo demasiado grande para convertirlo en el navegador.'],
    [/could not find codec parameters|Could not find tag for codec/i, 'Ese contenido no se puede guardar en el formato elegido.'],
  ];
  for (const [re, msg] of known) if (re.test(text)) return msg;
  const errLine = [...lines].reverse().find((l) => /error|invalid|failed|not supported|unable/i.test(l) && !/^\s*$/.test(l));
  return errLine ? `ffmpeg: ${errLine.trim()}` : 'La conversión falló por un motivo desconocido.';
}
