/**
 * Autoprueba: convierte un audio de prueba a todos los formatos y con los efectos
 * principales, y comprueba el resultado leyéndolo otra vez. Sirve para saber que el
 * motor funciona en este ordenador y para detectar fallos al tocar el código.
 */
import type { Engine } from './engine';
import { NULL_OUT } from './plan';
import { convertFile, probeFile } from './pipeline';
import { effectiveTags, parseLoudnorm, parseMaxVolume, readTag } from './probe';
import { normalizeSettings, type FileOverrides, type Settings } from './settings';
import { formatNumber } from './util';
import { makeTestCover, makeTestWav } from './wave';

interface Expect {
  codec: string;
  rate?: number;
  channels?: number;
  depth?: number;
  tag?: [string, string];
  cover?: boolean;
  /** Duración esperada ± 0,25 s. */
  duration?: number;
  /** Pico máximo esperado en dB (± 0,4 dB). */
  peak?: number;
  /** Sonoridad esperada en LUFS (± 2 LUFS). */
  lufs?: number;
}

interface Case {
  label: string;
  settings: Partial<Settings>;
  overrides?: FileOverrides;
  cover?: boolean;
  expect: Expect;
}

const TAGS = { title: 'Prueba ñandú', artist: 'Conversor', album: 'Autoprueba', date: '2026' };

export const CASES: Case[] = [
  { label: 'MP3 192 kbps constante', settings: { format: 'mp3', mode: 'cbr', bitrate: 192 }, expect: { codec: 'mp3', rate: 44100, channels: 2 } },
  { label: 'MP3 variable V2', settings: { format: 'mp3', mode: 'vbr', vbrQuality: 2 }, expect: { codec: 'mp3' } },
  { label: 'MP3 media 128 kbps mono', settings: { format: 'mp3', mode: 'abr', bitrate: 128, channels: 'mono' }, expect: { codec: 'mp3', channels: 1 } },
  { label: 'MP3 16 kbps (baja la frecuencia sola)', settings: { format: 'mp3', mode: 'cbr', bitrate: 16 }, expect: { codec: 'mp3', rate: 11025 } },
  { label: 'MP3 320 kbps a 48 kHz', settings: { format: 'mp3', mode: 'cbr', bitrate: 320, sampleRate: 48000 }, expect: { codec: 'mp3', rate: 48000 } },
  { label: 'M4A AAC 256 kbps', settings: { format: 'm4a', bitrate: 256 }, expect: { codec: 'aac', rate: 44100, channels: 2 } },
  { label: 'M4A AAC 48 kbps mono 22 kHz', settings: { format: 'm4a', bitrate: 48, channels: 'mono', sampleRate: 22050 }, expect: { codec: 'aac', rate: 22050, channels: 1 } },
  { label: 'AAC suelto (.aac)', settings: { format: 'aac', bitrate: 128 }, expect: { codec: 'aac' } },
  { label: 'M4R tono de iPhone', settings: { format: 'm4r', bitrate: 256 }, expect: { codec: 'aac' } },
  { label: 'Opus 96 kbps', settings: { format: 'opus', mode: 'vbr', bitrate: 96 }, expect: { codec: 'opus', channels: 2 } },
  { label: 'Opus voz 24 kbps mono', settings: { format: 'opus', mode: 'cbr', bitrate: 24, channels: 'mono', sampleRate: 16000, opusApplication: 'voip' }, expect: { codec: 'opus', channels: 1 } },
  { label: 'Opus variable limitada 10 ms', settings: { format: 'opus', mode: 'abr', bitrate: 64, opusFrame: 10, opusApplication: 'lowdelay' }, expect: { codec: 'opus' } },
  { label: 'WebM Opus', settings: { format: 'webm', bitrate: 128 }, expect: { codec: 'opus' } },
  { label: 'OGG Vorbis q5', settings: { format: 'ogg', mode: 'vbr', vbrQuality: 5 }, expect: { codec: 'vorbis' } },
  { label: 'OGG Vorbis q−1', settings: { format: 'ogg', mode: 'vbr', vbrQuality: -1 }, expect: { codec: 'vorbis' } },
  { label: 'OGG Vorbis 128 kbps media', settings: { format: 'ogg', mode: 'abr', bitrate: 128 }, expect: { codec: 'vorbis' } },
  { label: 'FLAC 16 bits nivel 8', settings: { format: 'flac', bitDepth: 16, encoderLevel: 8 }, expect: { codec: 'flac', depth: 16 } },
  { label: 'FLAC 24 bits 96 kHz', settings: { format: 'flac', bitDepth: 24, sampleRate: 96000 }, expect: { codec: 'flac', depth: 24, rate: 96000 } },
  { label: 'ALAC 16 bits', settings: { format: 'alac', bitDepth: 16 }, expect: { codec: 'alac', depth: 16 } },
  { label: 'ALAC 24 bits', settings: { format: 'alac', bitDepth: 24 }, expect: { codec: 'alac', depth: 24 } },
  { label: 'WAV 16 bits', settings: { format: 'wav', pcm: 's16' }, expect: { codec: 'pcm_s16le', rate: 44100 } },
  { label: 'WAV 24 bits 48 kHz', settings: { format: 'wav', pcm: 's24', sampleRate: 48000 }, expect: { codec: 'pcm_s24le', rate: 48000 } },
  { label: 'WAV 32 bits entero', settings: { format: 'wav', pcm: 's32' }, expect: { codec: 'pcm_s32le' } },
  { label: 'WAV 32 bits flotante', settings: { format: 'wav', pcm: 'f32' }, expect: { codec: 'pcm_f32le' } },
  { label: 'WAV 64 bits flotante', settings: { format: 'wav', pcm: 'f64' }, expect: { codec: 'pcm_f64le' } },
  { label: 'WAV 8 bits', settings: { format: 'wav', pcm: 'u8' }, expect: { codec: 'pcm_u8' } },
  { label: 'WAV A-law 8 kHz mono', settings: { format: 'wav', pcm: 'alaw', sampleRate: 8000, channels: 'mono' }, expect: { codec: 'pcm_alaw', rate: 8000, channels: 1 } },
  { label: 'WAV µ-law', settings: { format: 'wav', pcm: 'mulaw' }, expect: { codec: 'pcm_mulaw' } },
  { label: 'WAV IMA ADPCM', settings: { format: 'wav', pcm: 'ima' }, expect: { codec: 'adpcm_ima_wav' } },
  { label: 'WAV Microsoft ADPCM', settings: { format: 'wav', pcm: 'msadpcm' }, expect: { codec: 'adpcm_ms' } },
  { label: 'AIFF 16 bits', settings: { format: 'aiff', pcm: 's16' }, expect: { codec: 'pcm_s16be' } },
  { label: 'AIFF 24 bits', settings: { format: 'aiff', pcm: 's24' }, expect: { codec: 'pcm_s24be' } },
  { label: 'AIFF 32 bits flotante', settings: { format: 'aiff', pcm: 'f32' }, expect: { codec: 'pcm_f32be' } },
  { label: 'WMA 128 kbps', settings: { format: 'wma', bitrate: 128 }, expect: { codec: 'wmav2' } },
  { label: 'AC3 192 kbps', settings: { format: 'ac3', bitrate: 192 }, expect: { codec: 'ac3' } },
  { label: 'MP2 192 kbps', settings: { format: 'mp2', bitrate: 192 }, expect: { codec: 'mp2' } },
  { label: 'Sin recodificar con recorte', settings: { format: 'copy' }, overrides: { trimStart: 0.5, trimEnd: 2 }, expect: { codec: 'pcm_s16le', duration: 1.5 } },
  { label: 'Recorte de 1 s en MP3', settings: { format: 'mp3' }, overrides: { trimStart: 1, trimEnd: 2 }, expect: { codec: 'mp3', duration: 1 } },
  { label: 'Quitar silencios de los extremos', settings: { format: 'wav', silenceStart: true, silenceEnd: true }, expect: { codec: 'pcm_s16le', duration: 2.15 } },
  { label: 'Acortar silencios largos', settings: { format: 'mp3', silenceMiddle: true, silenceMinDuration: 0.3 }, expect: { codec: 'mp3' } },
  { label: 'Velocidad ×1,5 y tono +2', settings: { format: 'mp3', speed: 1.5, pitch: 2 }, expect: { codec: 'mp3', duration: 2 } },
  { label: 'Velocidad ×0,4', settings: { format: 'opus', speed: 0.4 }, expect: { codec: 'opus', duration: 7.5 } },
  {
    label: 'Fundidos, filtros, ruido y compresor',
    settings: { format: 'm4a', fadeIn: 0.5, fadeOut: 0.5, highpass: 80, lowpass: 12000, denoise: 2, dynamics: 2, volumeDb: 3 },
    expect: { codec: 'aac' },
  },
  { label: 'Normalizar picos a −1 dB', settings: { format: 'wav', normalize: 'peak', peakTarget: -1 }, expect: { codec: 'pcm_s16le', peak: -1 } },
  { label: 'Igualar sonoridad a −16 LUFS', settings: { format: 'wav', normalize: 'loudness', loudnessTarget: -16 }, expect: { codec: 'pcm_s16le', rate: 44100, lufs: -16 } },
  { label: 'Solo canal izquierdo', settings: { format: 'wav', channels: 'left' }, expect: { codec: 'pcm_s16le', channels: 1 } },
  { label: 'Intercambiar canales', settings: { format: 'flac', channels: 'swap' }, expect: { codec: 'flac', channels: 2 } },
  { label: 'Etiquetas en MP3', settings: { format: 'mp3', tags: TAGS }, expect: { codec: 'mp3', tag: ['title', TAGS.title] } },
  { label: 'Etiquetas en OGG', settings: { format: 'ogg', tags: TAGS }, expect: { codec: 'vorbis', tag: ['artist', TAGS.artist] } },
  { label: 'Etiquetas en Opus', settings: { format: 'opus', tags: TAGS }, expect: { codec: 'opus', tag: ['title', TAGS.title] } },
  { label: 'Etiquetas en FLAC', settings: { format: 'flac', tags: TAGS }, expect: { codec: 'flac', tag: ['album', TAGS.album] } },
  { label: 'Etiquetas en M4A', settings: { format: 'm4a', tags: TAGS }, expect: { codec: 'aac', tag: ['title', TAGS.title] } },
  { label: 'Etiquetas en WAV', settings: { format: 'wav', tags: TAGS }, expect: { codec: 'pcm_s16le', tag: ['title', TAGS.title] } },
  { label: 'Carátula en MP3', settings: { format: 'mp3' }, cover: true, expect: { codec: 'mp3', cover: true } },
  { label: 'Carátula en M4A', settings: { format: 'm4a' }, cover: true, expect: { codec: 'aac', cover: true } },
  { label: 'Carátula en FLAC', settings: { format: 'flac' }, cover: true, expect: { codec: 'flac', cover: true } },
  { label: 'Carátula en ALAC', settings: { format: 'alac' }, cover: true, expect: { codec: 'alac', cover: true } },
  { label: 'Carátula en AIFF', settings: { format: 'aiff' }, cover: true, expect: { codec: 'pcm_s16be', cover: true } },
];

export interface SelfTestResult {
  label: string;
  ok: boolean;
  detail: string;
  seconds: number;
}

/** Mide el pico (dB) o la sonoridad (LUFS) de un resultado, con el motor de conversión. */
async function measure(engine: Engine, blob: Blob, what: 'peak' | 'lufs'): Promise<number | null> {
  const name = 'medida_in.bin';
  await engine.write(name, new Uint8Array(await blob.arrayBuffer()));
  try {
    const filter = what === 'peak' ? 'volumedetect' : 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json';
    const r = await engine.run(['-hide_banner', '-i', name, '-map', '0:a:0', '-af', filter, '-f', 'null', NULL_OUT]);
    return what === 'peak' ? parseMaxVolume(r.lines) : (parseLoudnorm(r.lines)?.input_i ?? null);
  } finally {
    await engine.remove(name);
  }
}

/**
 * `converter` hace las conversiones y `prober` solo lee: ffprobe y ffmpeg no se pueden
 * mezclar en la misma instancia (las pasadas de ffmpeg posteriores fallan sin avisar).
 */
export async function runSelfTest(
  converter: Engine,
  prober: Engine,
  onResult: (r: SelfTestResult, index: number, total: number) => void,
  shouldStop: () => boolean,
): Promise<SelfTestResult[]> {
  const wav = new Blob([makeTestWav() as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
  const info = await probeFile(prober, wav, 'prueba.wav');
  const coverData = await makeTestCover();
  const results: SelfTestResult[] = [];
  for (let i = 0; i < CASES.length; i++) {
    if (shouldStop()) break;
    const c = CASES[i];
    const t0 = performance.now();
    let result: SelfTestResult;
    try {
      const settings = normalizeSettings({ ...c.settings, keepTags: true, keepCover: true });
      const out = await convertFile(
        converter,
        {
          file: wav,
          fileName: 'prueba.wav',
          info,
          settings,
          overrides: c.overrides,
          index: i,
          coverImage: c.cover ? { data: coverData, type: 'image/png', name: 'portada.png' } : null,
        },
        () => undefined,
      );
      const back = await probeFile(prober, out.blob, out.name);
      const a = back.audio[0];
      const problems: string[] = [];
      const e = c.expect;
      for (const n of out.notes) if (/No se pudo|falló|salió vacío/.test(n)) problems.push(n);
      if (e.peak != null) {
        const p = await measure(converter, out.blob, 'peak');
        if (p == null || Math.abs(p - e.peak) > 0.4) problems.push(`pico ${p == null ? '?' : formatNumber(p, 1)} dB (se esperaban ${formatNumber(e.peak, 1)})`);
      }
      if (e.lufs != null) {
        const l = await measure(converter, out.blob, 'lufs');
        if (l == null || Math.abs(l - e.lufs) > 2) problems.push(`sonoridad ${l == null ? '?' : formatNumber(l, 1)} LUFS (se esperaban ${formatNumber(e.lufs, 1)})`);
      }
      if (a.codec !== e.codec) problems.push(`códec ${a.codec} (se esperaba ${e.codec})`);
      if (e.rate && a.sampleRate !== e.rate) problems.push(`frecuencia ${a.sampleRate} (se esperaba ${e.rate})`);
      if (e.channels && a.channels !== e.channels) problems.push(`${a.channels} canales (se esperaban ${e.channels})`);
      if (e.depth && a.bitDepth !== e.depth) problems.push(`${a.bitDepth} bits (se esperaban ${e.depth})`);
      if (e.tag) {
        const got = readTag(effectiveTags(back), e.tag[0]);
        if (got !== e.tag[1]) problems.push(`etiqueta ${e.tag[0]} = «${got}»`);
      }
      if (e.cover && back.coverIndex == null) problems.push('sin carátula');
      if (e.duration != null) {
        const d = back.duration ?? a.duration ?? 0;
        if (Math.abs(d - e.duration) > 0.25) problems.push(`dura ${formatNumber(d, 2)} s (se esperaban ${formatNumber(e.duration, 2)})`);
      }
      const desc = [
        out.name,
        `${Math.round(out.blob.size / 1024)} KB`,
        a.sampleRate ? `${a.sampleRate} Hz` : '',
        a.channels ? `${a.channels} c` : '',
        back.duration ? `${formatNumber(back.duration, 2)} s` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      result = {
        label: c.label,
        ok: problems.length === 0,
        detail: problems.length ? `${problems.join('; ')} — ${desc}` : desc,
        seconds: (performance.now() - t0) / 1000,
      };
    } catch (err) {
      result = { label: c.label, ok: false, detail: err instanceof Error ? err.message : String(err), seconds: (performance.now() - t0) / 1000 };
    }
    results.push(result);
    onResult(result, i, CASES.length);
  }
  return results;
}
