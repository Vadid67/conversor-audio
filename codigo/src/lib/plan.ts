/**
 * Plan de una conversión: a partir de los ajustes y de lo que tiene el archivo decide
 * códec, frecuencia, canales, tramo, filtros, etiquetas y carátula, ajusta lo que el
 * formato no admite (con una nota para el usuario), calcula el tamaño aproximado y
 * escribe las órdenes de ffmpeg de cada paso.
 */
import {
  copyTarget,
  floorBitrate,
  getFormat,
  nearestRate,
  pcmDef,
  type FormatDef,
  type PcmDef,
} from './formats';
import { effectiveTags, type LoudnessMeasure, type MediaInfo } from './probe';
import { TAG_KEYS, type FileOverrides, type Settings, type Tags } from './settings';
import { baseName, clamp, ffSeconds, formatRate, safeFileName } from './util';

export interface PlanInput {
  settings: Settings;
  info: MediaInfo;
  fileName: string;
  fileSize: number;
  overrides?: FileOverrides;
  /** Hay una imagen nueva para la carátula. */
  coverImage?: boolean;
  /** Ya se han quitado los silencios de los extremos (no hace falta analizarlos otra vez). */
  silenceDone?: boolean;
}

export interface Plan {
  format: FormatDef;
  copy: boolean;
  ext: string;
  mime: string;
  codec: string;
  track: number;
  start: number;
  /** Final del tramo en segundos del original; null = hasta el final. */
  end: number | null;
  segDuration: number | null;
  outDuration: number | null;
  speed: number;
  fadeIn: number;
  fadeOut: number;
  inRate: number | null;
  outRate: number | null;
  inChannels: number | null;
  outChannels: number | null;
  pan: string | null;
  pcm: PcmDef | null;
  /** El original tiene más de 16 bits o es con pérdida (decodificado en coma flotante). */
  srcHigh: boolean;
  bitDepth: 16 | 24 | null;
  sampleFmt: string | null;
  bitrate: number | null;
  vbrQuality: number | null;
  cover: 'none' | 'source' | 'image';
  coverIndex: number | null;
  tagsAt: 'global' | 'stream';
  needsSilencePass: boolean;
  levelPass: 'none' | 'peak' | 'loudness';
  effects: string[];
  /** Cosas que se han ajustado solas (para que el usuario lo sepa). */
  notes: string[];
  /** Cosas que pueden salir mal o no tienen sentido. */
  warnings: string[];
  estimate: number | null;
}

/** Efectos activados, en palabras. */
export function activeEffects(s: Settings): string[] {
  const out: string[] = [];
  if (s.silenceStart || s.silenceEnd) out.push('quitar silencios de los extremos');
  if (s.silenceMiddle) out.push('acortar silencios largos');
  if (s.fadeIn > 0) out.push('fundido de entrada');
  if (s.fadeOut > 0) out.push('fundido de salida');
  if (s.highpass > 0) out.push('filtro de graves');
  if (s.lowpass > 0) out.push('filtro de agudos');
  if (s.denoise > 0) out.push('reducción de ruido');
  if (s.pitch !== 0) out.push('cambio de tono');
  if (Math.abs(s.speed - 1) > 1e-6) out.push('cambio de velocidad');
  if (s.dynamics > 0) out.push('compresor');
  if (s.volumeDb !== 0) out.push('volumen');
  if (s.normalize === 'peak') out.push('normalizar picos');
  if (s.normalize === 'loudness') out.push('igualar sonoridad');
  if (['left', 'right', 'swap'].includes(s.channels)) out.push('canales');
  return out;
}

function channelName(n: number): string {
  return n === 1 ? 'mono' : n === 2 ? 'estéreo' : `${n} canales`;
}

export function planJob(input: PlanInput): Plan {
  const { settings: s, info } = input;
  const o = input.overrides ?? {};
  const f = getFormat(s.format);
  const copy = f.kind === 'copy';
  const notes: string[] = [];
  const warnings: string[] = [];
  const track = clamp(o.track ?? 0, 0, Math.max(0, info.audio.length - 1));
  const st = info.audio[track];
  const dur = info.duration ?? st.duration;

  // ---- Tramo ----
  let start = Math.max(0, o.trimStart ?? 0);
  let end = o.trimEnd ?? null;
  if (dur != null && start >= dur) {
    warnings.push('El inicio del recorte está después del final del audio; se ignora.');
    start = 0;
  }
  if (dur != null && end != null && end >= dur - 0.001) end = null;
  if (end != null && end <= start) {
    warnings.push('El final del recorte es anterior al inicio; se ignora.');
    end = null;
  }
  const speed = copy ? 1 : s.speed;
  if (f.maxDuration) {
    const available = (end ?? dur ?? 0) - start;
    if (available / speed > f.maxDuration + 0.001) {
      end = start + f.maxDuration * speed;
      notes.push(`Se corta a ${f.maxDuration} s, el máximo de los tonos de iPhone. Usa «Recortar» para elegir el trozo.`);
    }
  }
  const segDuration = end != null ? end - start : dur != null ? Math.max(0, dur - start) : null;
  const outDuration = segDuration != null ? segDuration / speed : null;

  // ---- Destino ----
  const ct = copy ? copyTarget(st.codec) : null;
  const ext = ct ? ct.ext : f.ext;
  const mime = ct ? ct.mime : f.mime;

  // ---- Canales ----
  const inChannels = st.channels;
  let outChannels: number | null = null;
  let pan: string | null = null;
  let pcm: PcmDef | null = null;
  if (f.kind === 'pcm') pcm = pcmDef(f.pcm?.includes(s.pcm) ? s.pcm : (f.pcm?.[0] ?? 's16'));
  if (!copy) {
    const maxCh = Math.min(f.maxChannels, pcm?.maxChannels ?? 99);
    const srcCh = inChannels ?? 2;
    switch (s.channels) {
      case 'original':
        outChannels = Math.min(srcCh, maxCh);
        if (srcCh > maxCh) notes.push(`Se mezcla a ${channelName(maxCh)}: ${f.label}${pcm?.maxChannels ? ` (${pcm.label})` : ''} admite como máximo ${maxCh} canales.`);
        break;
      case 'mono':
        outChannels = 1;
        break;
      case 'stereo':
        outChannels = Math.min(2, maxCh);
        break;
      case 'left':
      case 'right':
        outChannels = 1;
        if (srcCh < 2) notes.push('El original ya es mono: no hay canal izquierdo ni derecho que separar.');
        else pan = s.channels === 'left' ? 'pan=mono|c0=c0' : 'pan=mono|c0=c1';
        break;
      case 'swap':
        if (srcCh < 2) {
          outChannels = 1;
          notes.push('El original es mono: no hay canales que intercambiar.');
        } else {
          outChannels = Math.min(2, maxCh);
          pan = outChannels === 2 ? 'pan=stereo|c0=c1|c1=c0' : null;
          if (srcCh > 2) notes.push('Al intercambiar canales solo se conservan los dos delanteros.');
        }
        break;
    }
  }

  // ---- Frecuencia ----
  const inRate = st.sampleRate;
  let outRate: number | null = null;
  if (!copy) {
    const anyRate = f.kind === 'pcm' || f.kind === 'lossless' || f.id === 'ogg';
    if (s.sampleRate) {
      outRate = anyRate ? s.sampleRate : nearestRate(s.sampleRate, f.sampleRates);
      if (outRate !== s.sampleRate) notes.push(`${f.label} no admite ${formatRate(s.sampleRate)}: se usa ${formatRate(outRate)}.`);
    } else if (inRate) {
      outRate = anyRate ? Math.min(inRate, 384000) : nearestRate(inRate, f.sampleRates);
      if (outRate !== inRate) notes.push(`${f.label} no admite ${formatRate(inRate)}: se usa ${formatRate(outRate)}.`);
    }
  }

  // ---- Calidad ----
  let bitrate: number | null = null;
  let vbrQuality: number | null = null;
  if (!copy && f.kind === 'lossy') {
    if (s.mode === 'vbr' && f.vbr) vbrQuality = clamp(Math.round(s.vbrQuality), f.vbr.min, f.vbr.max);
    else bitrate = f.bitrates.includes(s.bitrate) ? s.bitrate : floorBitrate(s.bitrate, f.bitrates);
  }
  const ch = outChannels ?? 2;
  if (bitrate != null && f.id === 'mp3') {
    if (outRate && outRate < 16000 && bitrate > 64) {
      bitrate = 64;
      notes.push('Con menos de 16 kHz, MP3 llega como mucho a 64 kbps.');
    } else if (outRate && outRate < 32000 && bitrate > 160) {
      bitrate = 160;
      notes.push('Con menos de 32 kHz, MP3 llega como mucho a 160 kbps.');
    }
    if (outRate && outRate >= 32000 && bitrate < 32) {
      if (!s.sampleRate) {
        const lowered = bitrate <= 8 ? 8000 : bitrate <= 16 ? 11025 : 22050;
        notes.push(`Para ${bitrate} kbps se baja la frecuencia a ${formatRate(lowered)} (MP3 no baja de 32 kbps a 32 kHz o más).`);
        outRate = lowered;
      } else {
        bitrate = 32;
        notes.push(`MP3 no baja de 32 kbps a ${formatRate(outRate)}: se usan 32 kbps.`);
      }
    }
  }
  if (bitrate != null && f.codec === 'aac' && outRate) {
    const max = Math.floor((6144 * outRate) / 1024 / 1000) * ch;
    if (bitrate > max) {
      bitrate = floorBitrate(max, f.bitrates);
      notes.push(`AAC admite como mucho ${max} kbps con ${formatRate(outRate)} y ${channelName(ch)}: se usan ${bitrate} kbps.`);
    }
  }
  if (bitrate != null && f.codec === 'libopus') {
    const max = 256 * ch;
    if (bitrate > max) {
      bitrate = floorBitrate(max, f.bitrates);
      notes.push(`Opus admite como mucho ${max} kbps en ${channelName(ch)}: se usan ${bitrate} kbps.`);
    }
    // Estéreo por debajo de 24 kbps rompe la libopus de ffmpeg.wasm (y suena fatal de todos modos).
    if (ch >= 2 && bitrate < 24) {
      bitrate = 24;
      notes.push('Opus en estéreo no baja de 24 kbps: se usan 24 kbps (en mono puedes bajar más).');
    }
  }
  if (bitrate != null && f.id === 'mp2') {
    if (ch === 1 && bitrate > 192) {
      bitrate = 192;
      notes.push('MP2 en mono llega como mucho a 192 kbps.');
    }
    if (ch >= 2 && (bitrate < 64 || bitrate === 80)) {
      bitrate = bitrate < 64 ? 64 : 96;
      notes.push(`MP2 en estéreo necesita al menos 64 kbps: se usan ${bitrate} kbps.`);
    }
  }
  if (bitrate != null && f.id === 'ac3') {
    const min = ch <= 2 ? 32 * ch : 64 * Math.ceil(ch / 2) * 2;
    if (bitrate < min) {
      bitrate = f.bitrates.find((b) => b >= min) ?? bitrate;
      notes.push(`AC3 con ${channelName(ch)} necesita al menos ${min} kbps: se usan ${bitrate} kbps.`);
    }
  }

  // ---- Profundidad ----
  let bitDepth: 16 | 24 | null = null;
  let sampleFmt: string | null = null;
  if (!copy && f.bitDepths) {
    bitDepth = s.bitDepth || (st.bitDepth && st.bitDepth > 16 ? 24 : 16);
    if (f.id === 'flac') sampleFmt = bitDepth === 24 ? 's32' : 's16';
    else sampleFmt = bitDepth === 24 ? 's32p' : 's16p';
  }
  const codec = copy ? 'copy' : pcm ? (f.id === 'aiff' ? (pcm.aiff ?? 'pcm_s16be') : pcm.wav) : f.codec;

  // ---- Carátula y etiquetas ----
  const coverCapable = copy ? ct!.cover : f.cover;
  let cover: Plan['cover'] = 'none';
  if (s.keepCover && coverCapable) {
    if (input.coverImage) cover = 'image';
    else if (info.coverIndex != null) cover = 'source';
  }
  const oggTags = copy ? !!ct!.streamTags : !!f.streamTags || f.id === 'opus';
  const tagsAt: Plan['tagsAt'] = oggTags ? 'stream' : 'global';

  // ---- Efectos ----
  const effects = copy ? [] : activeEffects(s);
  if (copy && activeEffects(s).length) {
    warnings.push('«Sin recodificar» no cambia el sonido: no se aplican los efectos (solo recorte y etiquetas).');
  }
  if (info.hasVideo && !copy) notes.push('El archivo es un vídeo: se guarda solo su sonido.');
  if (copy && info.hasVideo) notes.push('El archivo es un vídeo: se guarda solo su sonido, sin recodificar.');

  // Fundidos en segundos de salida, sin pasar de la duración.
  let fadeIn = copy ? 0 : Math.max(0, s.fadeIn);
  let fadeOut = copy ? 0 : Math.max(0, s.fadeOut);
  if (outDuration != null && fadeIn + fadeOut > outDuration && fadeIn + fadeOut > 0) {
    const k = outDuration / (fadeIn + fadeOut);
    fadeIn *= k;
    fadeOut *= k;
    notes.push('Los fundidos eran más largos que el audio: se acortan.');
  }
  if (fadeOut > 0 && segDuration == null) {
    warnings.push('No se sabe cuánto dura el audio: no se puede poner el fundido de salida.');
    fadeOut = 0;
  }
  if (s.lowpass > 0 && outRate && s.lowpass >= outRate / 2) {
    notes.push(`El filtro de agudos (${s.lowpass} Hz) no hace nada a ${formatRate(outRate)}.`);
  }
  if (f.kind === 'lossless' && st && isLossy(st.codec)) {
    notes.push(`El original ya tiene pérdida (${st.codec.toUpperCase()}): ${f.label} no recupera calidad y ocupará más.`);
  }
  if (f.kind === 'pcm' && isLossy(st.codec)) {
    notes.push(`El original es ${st.codec.toUpperCase()}: en ${f.label} ocupará mucho más sin sonar mejor.`);
  }

  const plan: Plan = {
    format: f,
    copy,
    ext,
    mime,
    codec,
    track,
    start,
    end,
    segDuration,
    outDuration,
    speed,
    fadeIn,
    fadeOut,
    inRate,
    outRate,
    inChannels,
    outChannels,
    pan,
    pcm,
    srcHigh: (st.bitDepth ?? 16) > 16 || isLossy(st.codec) || /^(flt|dbl)/.test(st.sampleFmt),
    bitDepth,
    sampleFmt,
    bitrate,
    vbrQuality,
    cover,
    coverIndex: info.coverIndex,
    tagsAt,
    needsSilencePass: !copy && !input.silenceDone && (s.silenceStart || s.silenceEnd),
    levelPass: copy ? 'none' : s.normalize === 'peak' ? 'peak' : s.normalize === 'loudness' ? 'loudness' : 'none',
    effects,
    notes,
    warnings,
    estimate: null,
  };
  plan.estimate = estimateBytes(plan, info, input.fileSize);
  return plan;
}

export function isLossy(codec: string): boolean {
  return /^(mp3|mp2|mp1|aac|vorbis|opus|wma|ac3|eac3|amr|dts|atrac|ra_|cook|gsm|qdm|speex|nellymoser|adpcm)/.test(codec);
}

/** Tamaño aproximado del resultado en bytes. */
export function estimateBytes(plan: Plan, info: MediaInfo, fileSize: number): number | null {
  const d = plan.outDuration;
  if (d == null) return null;
  const f = plan.format;
  if (plan.copy) {
    const total = info.duration;
    return total ? Math.round((fileSize * (plan.segDuration ?? total)) / total) : fileSize;
  }
  const rate = plan.outRate ?? plan.inRate ?? 44100;
  const ch = plan.outChannels ?? plan.inChannels ?? 2;
  if (f.kind === 'pcm' && plan.pcm) return Math.round((rate * ch * plan.pcm.bits * d) / 8) + 100;
  if (f.kind === 'lossless') {
    const raw = (rate * ch * (plan.bitDepth ?? 16) * d) / 8;
    const ratio = (plan.bitDepth === 24 ? 0.68 : 0.6) * (f.id === 'alac' ? 1.04 : 1);
    return Math.round(raw * ratio) + 8192;
  }
  let kbps = plan.bitrate ?? 0;
  if (plan.vbrQuality != null && f.vbr) {
    kbps = f.vbr.kbps[plan.vbrQuality - f.vbr.min] ?? 128;
    if (ch === 1) kbps *= 0.6;
  }
  const overhead = f.id === 'opus' || f.id === 'ogg' || f.id === 'webm' ? 1.008 : f.id === 'm4a' || f.id === 'm4r' ? 1.004 : 1.001;
  return Math.round(((kbps * 1000) / 8) * d * overhead) + 2048;
}

/** Nombre del archivo resultante según la plantilla. */
export function outputName(template: string, fileName: string, plan: Plan, index: number): string {
  const f = plan.format;
  const quality =
    plan.vbrQuality != null && f.vbr
      ? f.vbr.name(plan.vbrQuality)
      : plan.bitrate
        ? `${plan.bitrate}k`
        : plan.bitDepth
          ? `${plan.bitDepth}bit`
          : plan.pcm
            ? plan.pcm.id
            : '';
  const name = (template || '{nombre}')
    .replace(/\{nombre\}/gi, baseName(fileName))
    .replace(/\{formato\}/gi, plan.ext.toUpperCase())
    .replace(/\{calidad\}/gi, quality)
    .replace(/\{n\}/gi, String(index + 1).padStart(2, '0'));
  return `${safeFileName(name.trim() || baseName(fileName))}.${plan.ext}`;
}

/** Evita nombres repetidos dentro de una tanda: «nombre (2).mp3». */
export function uniqueName(name: string, used: Set<string>): string {
  let candidate = name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${stem} (${n++})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

// ---------- Filtros ----------

export interface LevelResult {
  maxVolume?: number | null;
  loudness?: LoudnessMeasure | null;
}

function num(n: number): string {
  return String(Math.round(n * 10000) / 10000);
}

/** Cadena de atempo para cualquier factor (cada atempo admite 0,5–2). */
export function tempoChain(factor: number): string[] {
  const out: string[] = [];
  let t = factor;
  while (t > 2 + 1e-9) {
    out.push('atempo=2');
    t /= 2;
  }
  while (t < 0.5 - 1e-9) {
    out.push('atempo=0.5');
    t /= 0.5;
  }
  if (Math.abs(t - 1) > 1e-6) out.push(`atempo=${num(t)}`);
  return out;
}

/**
 * Filtros de sonido en orden. `stage` = 'level' para el análisis de volumen (sin la
 * normalización), 'final' para la conversión.
 */
export function buildFilters(plan: Plan, s: Settings, stage: 'level' | 'final', level?: LevelResult): string[] {
  if (plan.copy) return [];
  const out: string[] = [];
  if (plan.pan) out.push(plan.pan);

  // Fundidos en el tiempo del original (antes de cambiar la velocidad).
  if (plan.fadeIn > 0) out.push(`afade=t=in:st=0:d=${num(plan.fadeIn * plan.speed)}`);
  if (plan.fadeOut > 0 && plan.segDuration != null) {
    const d = plan.fadeOut * plan.speed;
    out.push(`afade=t=out:st=${num(Math.max(0, plan.segDuration - d))}:d=${num(d)}`);
  }

  const nyquist = (plan.outRate ?? plan.inRate ?? 48000) / 2;
  if (s.highpass > 0) out.push(`highpass=f=${s.highpass}`);
  if (s.lowpass > 0 && s.lowpass < nyquist) out.push(`lowpass=f=${s.lowpass}`);
  if (s.denoise > 0) {
    const nr = [0, 6, 12, 20][s.denoise];
    const nf = [0, -50, -45, -40][s.denoise];
    out.push(`afftdn=nr=${nr}:nf=${nf}`);
  }
  if (s.silenceMiddle) {
    out.push(
      `silenceremove=stop_periods=-1:stop_duration=${num(Math.max(0.1, s.silenceMinDuration))}:stop_threshold=${s.silenceThreshold}dB:stop_silence=0.3`,
    );
  }

  let tempo = plan.speed;
  if (s.pitch !== 0) {
    const sr = plan.inRate ?? 44100;
    const factor = 2 ** (s.pitch / 12);
    out.push(`asetrate=${Math.round(sr * factor)}`, `aresample=${sr}`);
    tempo /= factor;
  }
  out.push(...tempoChain(tempo));

  if (s.dynamics === 1) out.push('acompressor=threshold=-18dB:ratio=2.5:attack=20:release=250:makeup=1.5');
  if (s.dynamics === 2) out.push('acompressor=threshold=-24dB:ratio=5:attack=10:release=200:makeup=2.5');
  if (s.volumeDb !== 0) out.push(`volume=${num(s.volumeDb)}dB`);

  if (stage === 'final') {
    const rate = plan.outRate ?? plan.inRate ?? 48000;
    if (plan.levelPass === 'peak' && level?.maxVolume != null) {
      const gain = s.peakTarget - level.maxVolume;
      if (Math.abs(gain) > 0.01) out.push(`volume=${num(gain)}dB`);
    }
    if (plan.levelPass === 'loudness') {
      const m = level?.loudness;
      const base = `loudnorm=I=${s.loudnessTarget}:TP=${s.truePeak}:LRA=11`;
      out.push(
        m
          ? `${base}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`
          : base,
      );
      // loudnorm trabaja a 192 kHz: se vuelve a la frecuencia de salida.
      out.push(`aresample=${rate}`);
    }
    // Ruido de redondeo (dither) al bajar a 16 bits o menos.
    const toInt16 =
      (plan.pcm && !plan.pcm.float && plan.pcm.bits <= 16 && ['s16', 'u8'].includes(plan.pcm.id)) || plan.bitDepth === 16;
    if (toInt16 && (out.length > 0 || (plan.inRate != null && plan.outRate != null && plan.inRate !== plan.outRate) || plan.srcHigh)) {
      out.push(plan.outRate ? `aresample=${plan.outRate}:dither_method=triangular_hp` : 'aresample=dither_method=triangular_hp');
    }
  }
  return out;
}


// ---------- Órdenes de ffmpeg ----------

/** Salida de los pasos de análisis: ffmpeg.wasm se aborta si se escribe en la salida estándar ("-"). */
export const NULL_OUT = 'nulo';

export interface FileNames {
  input: string;
  output: string;
  cover?: string;
  /** La imagen nueva no es JPEG ni PNG y hay que pasarla a JPEG. */
  coverNeedsEncode?: boolean;
}

export function inputArgs(plan: Plan): string[] {
  const a: string[] = [];
  if (plan.start > 0) a.push('-ss', ffSeconds(plan.start));
  if (plan.end != null) a.push('-t', ffSeconds(plan.end - plan.start));
  return a;
}

/** Paso de análisis: silencios al principio y al final del tramo. */
export function silenceArgs(plan: Plan, s: Settings, input: string): string[] {
  return [
    '-hide_banner',
    ...inputArgs(plan),
    '-i',
    input,
    '-map',
    `0:a:${plan.track}`,
    '-af',
    `silencedetect=noise=${s.silenceThreshold}dB:d=0.1`,
    '-f',
    'null',
    NULL_OUT,
  ];
}

/** Paso de análisis: pico máximo o sonoridad del resultado antes de normalizar. */
export function levelArgs(plan: Plan, s: Settings, input: string): string[] {
  const chain = buildFilters(plan, s, 'level');
  chain.push(
    plan.levelPass === 'peak' ? 'volumedetect' : `loudnorm=I=${s.loudnessTarget}:TP=${s.truePeak}:LRA=11:print_format=json`,
  );
  return ['-hide_banner', ...inputArgs(plan), '-i', input, '-map', `0:a:${plan.track}`, '-af', chain.join(','), '-f', 'null', NULL_OUT];
}

function codecArgs(plan: Plan, s: Settings): string[] {
  const f = plan.format;
  if (plan.copy) return ['-c:a', 'copy'];
  const a = ['-c:a', plan.codec];
  const lvl = s.encoderLevel >= 0 ? s.encoderLevel : (f.encoderLevel?.default ?? 0);
  switch (f.id) {
    case 'mp3':
      if (plan.vbrQuality != null) a.push('-q:a', String(plan.vbrQuality));
      else {
        a.push('-b:a', `${plan.bitrate}k`);
        if (s.mode === 'abr') a.push('-abr', '1');
      }
      a.push('-compression_level', String(lvl));
      if ((plan.outChannels ?? 2) === 2) a.push('-joint_stereo', s.jointStereo ? '1' : '0');
      break;
    case 'm4a':
    case 'aac':
    case 'm4r':
      a.push('-b:a', `${plan.bitrate}k`, '-profile:a', 'aac_low');
      break;
    case 'ogg':
      if (plan.vbrQuality != null) a.push('-q:a', String(plan.vbrQuality));
      else a.push('-b:a', `${plan.bitrate}k`);
      break;
    case 'opus':
    case 'webm':
      a.push(
        '-b:a',
        `${plan.bitrate}k`,
        '-vbr',
        s.mode === 'cbr' ? 'off' : s.mode === 'abr' ? 'constrained' : 'on',
        '-application',
        s.opusApplication,
        '-frame_duration',
        String(s.opusFrame),
        '-compression_level',
        String(lvl),
      );
      break;
    case 'flac':
      a.push('-compression_level', String(lvl));
      if (plan.sampleFmt) a.push('-sample_fmt', plan.sampleFmt);
      break;
    case 'alac':
      if (plan.sampleFmt) a.push('-sample_fmt', plan.sampleFmt);
      break;
    case 'wma':
    case 'ac3':
    case 'mp2':
      a.push('-b:a', `${plan.bitrate}k`);
      break;
  }
  return a;
}

/** Dónde tiene el original sus etiquetas. */
function sourceTagPlace(info: MediaInfo, track: number): 'global' | 'stream' {
  const tags = effectiveTags(info, track);
  return tags === info.tags ? 'global' : 'stream';
}

function metadataArgs(plan: Plan, s: Settings, info: MediaInfo, fileTags?: Tags): string[] {
  const a: string[] = [];
  if (!s.keepTags) {
    a.push('-map_metadata', '-1', '-map_metadata:s:a', '-1');
  } else if (plan.tagsAt === 'global') {
    a.push('-map_metadata', sourceTagPlace(info, plan.track) === 'stream' ? `0:s:a:${plan.track}` : '0');
  } else if (sourceTagPlace(info, plan.track) === 'global') {
    a.push('-map_metadata:s:a:0', '0:g');
  }
  const spec = plan.tagsAt === 'stream' ? '-metadata:s:a:0' : '-metadata';
  const merged: Tags = { ...s.tags, ...(fileTags ?? {}) };
  for (const k of TAG_KEYS) {
    const v = merged[k]?.trim();
    if (v) a.push(spec, `${k}=${v}`);
  }
  return a;
}

function muxerArgs(plan: Plan): string[] {
  const ext = plan.ext;
  const a: string[] = [];
  if (plan.format.muxer) a.push('-f', plan.format.muxer);
  if (ext === 'mp3') a.push('-id3v2_version', '3');
  if (ext === 'm4a' || ext === 'm4r') a.push('-movflags', '+faststart');
  if (ext === 'aiff') a.push('-write_id3v2', '1', '-id3v2_version', '3');
  if (ext === 'wav' && (plan.estimate ?? 0) > 3.9 * 1024 ** 3) a.push('-rf64', 'auto');
  return a;
}

/** Orden completa de la conversión final. */
export function finalArgs(
  plan: Plan,
  s: Settings,
  info: MediaInfo,
  names: FileNames,
  level?: LevelResult,
  fileTags?: Tags,
  withCover = true,
): string[] {
  const cover = withCover ? plan.cover : 'none';
  const a = ['-hide_banner', ...inputArgs(plan), '-i', names.input];
  if (cover === 'image' && names.cover) a.push('-i', names.cover);
  a.push('-map', `0:a:${plan.track}`);
  if (cover === 'source' && plan.coverIndex != null) a.push('-map', `0:v:${plan.coverIndex}`);
  if (cover === 'image' && names.cover) a.push('-map', '1:v:0');
  const chain = buildFilters(plan, s, 'final', level);
  if (chain.length) a.push('-af', chain.join(','));
  a.push(...codecArgs(plan, s));
  if (plan.outRate) a.push('-ar', String(plan.outRate));
  if (plan.outChannels && !plan.pan) a.push('-ac', String(plan.outChannels));
  if (cover !== 'none') {
    a.push(
      '-c:v',
      cover === 'image' && names.coverNeedsEncode ? 'mjpeg' : 'copy',
      '-disposition:v:0',
      'attached_pic',
      '-metadata:s:v:0',
      'title=Album cover',
      '-metadata:s:v:0',
      'comment=Cover (front)',
    );
  }
  a.push(...metadataArgs(plan, s, info, fileTags));
  a.push(...muxerArgs(plan));
  a.push('-y', names.output);
  return a;
}
