/**
 * Videoclip: junta una canción con un vídeo o con una foto y saca un MP4.
 *
 * - Vídeo: si su imagen ya vale para MP4 (H.264, HEVC, MPEG-4) y no se cambia el formato de la
 *   pantalla, se copia tal cual (rápido y sin perder calidad); solo se pone el sonido nuevo.
 * - Foto: se compone en el navegador (así respeta la orientación de las fotos del móvil), se
 *   codifican unos segundos y se repiten sin recodificar hasta que acaba la canción.
 */
import type { Engine } from './engine';
import { explainError, parseProgressTime } from './probe';
import { ffSeconds, formatTime, parseTime, uid } from './util';

export type ClipFrame = 'original' | 'horizontal' | 'vertical' | 'square';
export type ClipFit = 'blur' | 'crop' | 'bars';

export interface ClipOptions {
  frame: ClipFrame;
  fit: ClipFit;
  /** Lado corto de la imagen en puntos. */
  size: 720 | 1080;
  /** Con vídeo: hasta que acaba la canción o hasta que acaba el vídeo. */
  length: 'song' | 'video';
  videoSound: 'remove' | 'mix';
  /** Volumen del sonido del vídeo al mezclar, en %. */
  videoVolume: number;
  /** Momento de la canción por el que empezar («0:30»). */
  songStart: string;
  /** Segundo del vídeo en el que entra la canción. */
  songDelay: string;
  fade: boolean;
}

export const DEFAULT_CLIP: ClipOptions = {
  frame: 'original',
  fit: 'blur',
  size: 1080,
  length: 'song',
  videoSound: 'remove',
  videoVolume: 30,
  songStart: '',
  songDelay: '',
  fade: false,
};

export interface ClipVideo {
  duration: number;
  codec: string;
  /** Ya girado según la orientación guardada por el móvil. */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export interface ClipSong {
  duration: number;
  codec: string;
}

export type ClipPicture =
  | { kind: 'video'; path: string; info: ClipVideo }
  /** `path` es la imagen ya compuesta al tamaño final (ver `frameSize`). */
  | { kind: 'image'; path: string; width: number; height: number };

export interface ClipStep {
  args: string[];
  label: string;
  /** Duración de lo que produce el paso, para calcular el avance. */
  seconds: number;
  /** Parte de la barra de progreso que ocupa. */
  share: number;
}

export interface ClipPlan {
  steps: ClipStep[];
  seconds: number;
  width: number;
  height: number;
  /** El vídeo se copia sin recodificar. */
  copyVideo: boolean;
  notes: string[];
  warnings: string[];
  output: string;
  temps: string[];
}

/** Códecs de vídeo que se pueden meter tal cual en un MP4 que se vea en móviles y redes. */
const COPYABLE = new Set(['h264', 'hevc', 'mpeg4']);
const AAC = ['-c:a', 'aac', '-b:a', '256k'];
const STEREO = 'aformat=sample_rates=48000:channel_layouts=stereo';

export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Tamaño del MP4 según para dónde es. `original` conserva la forma, sin ampliar. */
export function frameSize(frame: ClipFrame, size: number, source: { width: number; height: number }): { width: number; height: number } {
  if (frame === 'horizontal') return { width: even((size * 16) / 9), height: size };
  if (frame === 'vertical') return { width: size, height: even((size * 16) / 9) };
  if (frame === 'square') return { width: size, height: size };
  const f = Math.min(1, size / Math.min(source.width, source.height));
  return { width: even(source.width * f), height: even(source.height * f) };
}

export function copiesVideo(opts: ClipOptions, video: ClipVideo): boolean {
  return opts.frame === 'original' && COPYABLE.has(video.codec);
}

/** Filtro que lleva el vídeo a `W`×`H` cuando hay que recodificarlo. */
function videoFilter(fit: ClipFit | null, W: number, H: number): string {
  if (fit === null) return `scale=${W}:${H}`;
  if (fit === 'crop') return `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
  if (fit === 'bars') return `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`;
  // El fondo se difumina en pequeño y se amplía: igual de borroso y mucho más rápido.
  const w = even(W / 4);
  const h = even(H / 4);
  return (
    `split[b0][f0];[b0]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=6:2,lutyuv=y=val*0.75,scale=${W}:${H}[back];` +
    `[f0]scale=${W}:${H}:force_original_aspect_ratio=decrease[front];[back][front]overlay=(W-w)/2:(H-h)/2`
  );
}

function time(text: string, what: string): number {
  if (!text.trim()) return 0;
  const v = parseTime(text);
  if (v == null) throw new Error(`No entiendo el tiempo de «${what}». Escríbelo como 45 o 1:30.`);
  return v;
}

export function planClip({ picture, song, songPath, opts }: { picture: ClipPicture; song: ClipSong; songPath: string; opts: ClipOptions }): ClipPlan {
  const start = time(opts.songStart, 'empezar la canción desde');
  const delay = time(opts.songDelay, 'la canción entra a los');
  if (!(song.duration > 0)) throw new Error('No se sabe cuánto dura la canción.');
  if (start >= song.duration) throw new Error(`La canción dura ${formatTime(song.duration)}: no puede empezar desde ahí.`);

  const songEnds = delay + song.duration - start;
  const video = picture.kind === 'video' ? picture.info : null;
  const total = video && opts.length === 'video' ? video.duration : songEnds;
  if (delay >= total) throw new Error('La canción entraría cuando el vídeo ya ha terminado.');

  const notes: string[] = [];
  const warnings: string[] = [];

  // ---- Sonido ----
  const chain: string[] = [];
  if (delay > 0) chain.push(`adelay=${Math.round(delay * 1000)}:all=1`);
  if (opts.fade) {
    const end = Math.min(total, songEnds);
    const d = Math.min(2, (end - delay) / 4);
    chain.push(`afade=t=in:st=${ffSeconds(delay)}:d=${ffSeconds(d)}`, `afade=t=out:st=${ffSeconds(end - d)}:d=${ffSeconds(d)}`);
  }
  const mix = !!video?.hasAudio && opts.videoSound === 'mix' && opts.videoVolume > 0;
  let audioGraph = '';
  if (mix) {
    audioGraph =
      `[0:a:0]${STEREO},volume=${(opts.videoVolume / 100).toFixed(2)}[fondo];` +
      `[1:a:0]${[...chain, STEREO].join(',')}[tema];` +
      `[fondo][tema]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.97:level=false[a]`;
  } else if (chain.length) audioGraph = `[1:a:0]${chain.join(',')}[a]`;
  const audioMap = audioGraph ? '[a]' : '1:a:0';
  const audioCodec = !audioGraph && song.codec === 'aac' ? ['-c:a', 'copy'] : AAC;

  const songInput = [...(start > 0 ? ['-ss', ffSeconds(start)] : []), '-i', songPath];
  const output = 'videoclip.mp4';
  // Etiquetas de la canción y ninguna del vídeo (los móviles guardan ahí hasta la ubicación).
  const tail = ['-map_metadata', '1', '-map_chapters', '-1', '-t', ffSeconds(total), '-movflags', '+faststart', output];

  if (picture.kind === 'image') {
    const { width, height } = picture;
    const segment = 'foto.mp4';
    const length = Math.max(1, Math.min(5, Math.ceil(total)));
    return {
      steps: [
        {
          label: 'Preparando la imagen',
          seconds: length,
          share: 0.65,
          args: ['-hide_banner', '-y', '-loop', '1', '-framerate', '25', '-i', picture.path, '-t', String(length), '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', '125', '-bf', '0', segment],
        },
        {
          label: 'Poniendo la canción',
          seconds: total,
          share: 0.35,
          args: ['-hide_banner', '-y', '-stream_loop', '-1', '-i', segment, ...songInput, ...(audioGraph ? ['-filter_complex', audioGraph] : []), '-map', '0:v:0', '-map', audioMap, '-c:v', 'copy', ...audioCodec, ...tail],
        },
      ],
      seconds: total,
      width,
      height,
      copyVideo: false,
      notes,
      warnings,
      output,
      temps: [segment, output],
    };
  }

  const info = picture.info;
  const loop = info.duration < total - 0.05;
  if (loop) notes.push('El vídeo es más corto que la canción: se repite hasta el final.');
  else if (info.duration > total + 0.5) notes.push('El vídeo se corta cuando termina la canción.');
  else if (opts.length === 'video' && songEnds > total + 0.5) notes.push('La canción se corta cuando termina el vídeo.');
  if (opts.length === 'video' && songEnds < total - 0.5) notes.push('La canción termina antes que el vídeo.');

  const copyVideo = copiesVideo(opts, info);
  const videoInput = [...(loop ? ['-stream_loop', '-1'] : []), '-i', picture.path];
  const { width, height } = copyVideo ? info : frameSize(opts.frame, opts.size, info);

  let args: string[];
  if (copyVideo) {
    args = ['-hide_banner', '-y', ...videoInput, ...songInput, ...(audioGraph ? ['-filter_complex', audioGraph] : []), '-map', '0:v:0', '-map', audioMap, '-c:v', 'copy', ...(info.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []), ...audioCodec, ...tail];
  } else {
    if (opts.frame === 'original') notes.push('Este vídeo no vale tal cual para MP4: se rehace la imagen.');
    warnings.push('Hay que rehacer la imagen del vídeo y eso va despacio: calcula unos 3 minutos por cada minuto de vídeo en HD (más en Full HD o en el móvil). No cierres la página.');
    const fps = info.fps > 31 ? 'fps=30,' : '';
    const graph = `[0:v:0]${fps}${videoFilter(opts.frame === 'original' ? null : opts.fit, width, height)},setsar=1,format=yuv420p[v]${audioGraph ? `;${audioGraph}` : ''}`;
    args = ['-hide_banner', '-y', ...videoInput, ...songInput, '-filter_complex', graph, '-map', '[v]', '-map', audioMap, '-c:v', 'libx264', '-preset', 'superfast', '-crf', '23', ...audioCodec, ...tail];
  }
  return {
    steps: [{ label: copyVideo ? 'Poniendo la canción' : 'Creando el vídeo', seconds: total, share: 1, args }],
    seconds: total,
    width,
    height,
    copyVideo,
    notes,
    warnings,
    output,
    temps: [output],
  };
}

/* ---------- Lectura del vídeo ---------- */

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function parseClipVideo(text: string): ClipVideo | null {
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const streams: Json[] = Array.isArray(data.streams) ? data.streams : [];
  const v = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const duration = Number(data.format?.duration ?? v?.duration);
  if (!v || !v.width || !v.height || !(duration > 0)) return null;
  const rotation = Number(v.side_data_list?.find((d: Json) => d.rotation != null)?.rotation ?? v.tags?.rotate ?? 0);
  const turned = Math.abs(rotation) % 180 === 90;
  const [num, den] = String(v.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    duration,
    codec: v.codec_name ?? '',
    width: turned ? v.height : v.width,
    height: turned ? v.width : v.height,
    fps: den ? num / den : 0,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}

export async function probeClip(engine: Engine, file: Blob, ext: string): Promise<ClipVideo> {
  const id = uid('v');
  const dir = `/sonda_${id}`;
  const name = `video.${ext}`;
  await engine.mount(dir, [{ name, data: file }]);
  try {
    const { text } = await engine.probe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', `${dir}/${name}`], `sonda_${id}.json`);
    const info = parseClipVideo(text);
    if (!info) throw new Error('No se reconoce como vídeo.');
    return info;
  } finally {
    await engine.unmount(dir);
  }
}

/* ---------- Ejecución ---------- */

/** Carpeta del motor donde se montan la canción y el vídeo o la foto. */
export const CLIP_DIR = '/entrada';

export async function runClip(engine: Engine, inputs: { name: string; data: Blob }[], plan: ClipPlan, onProgress: (fraction: number, stage: string) => void): Promise<Blob> {
  await engine.fresh(); // con toda la memoria libre: un vídeo ocupa mucho
  try {
    await engine.mount(CLIP_DIR, inputs);
    let done = 0;
    for (const step of plan.steps) {
      onProgress(done, step.label);
      const { code, lines } = await engine.run(step.args, (line) => {
        const t = parseProgressTime(line);
        if (t != null) onProgress(done + step.share * Math.min(1, Math.max(0, t) / step.seconds), step.label);
      });
      if (code !== 0) throw new Error(explainError(lines));
      done += step.share;
    }
    const data = await engine.read(plan.output);
    return new Blob([data as Uint8Array<ArrayBuffer>], { type: 'video/mp4' });
  } finally {
    await engine.unmount(CLIP_DIR);
    await engine.remove(...plan.temps);
  }
}

/* ---------- La foto ---------- */

function draw(ctx: CanvasRenderingContext2D, img: ImageBitmap | HTMLCanvasElement, W: number, H: number, mode: 'cover' | 'contain') {
  const f = (mode === 'cover' ? Math.max : Math.min)(W / img.width, H / img.height);
  const w = img.width * f;
  const h = img.height * f;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

function context(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('El navegador no deja preparar la imagen.');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

/** Fondo difuminado sin depender de `ctx.filter` (el iPhone no lo tiene): reducir y ampliar a pasos. */
function blurred(img: ImageBitmap, W: number, H: number): HTMLCanvasElement {
  let layer = document.createElement('canvas');
  draw(context(layer, Math.max(2, Math.round(W / 40)), Math.max(2, Math.round(H / 40))), img, layer.width, layer.height, 'cover');
  while (layer.width < W / 2) {
    const next = document.createElement('canvas');
    context(next, Math.min(W, layer.width * 2), Math.min(H, layer.height * 2)).drawImage(layer, 0, 0, next.width, next.height);
    layer = next;
  }
  return layer;
}

/** Dibuja la foto como quedará en el vídeo (sirve igual para la vista previa). */
export function drawFrame(canvas: HTMLCanvasElement, img: ImageBitmap, width: number, height: number, fit: ClipFit): void {
  const ctx = context(canvas, width, height);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  if (fit === 'crop') return draw(ctx, img, width, height, 'cover');
  if (fit === 'blur') {
    ctx.drawImage(blurred(img, width, height), 0, 0, width, height);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.fillRect(0, 0, width, height);
  }
  draw(ctx, img, width, height, 'contain');
}

export async function framePng(img: ImageBitmap, width: number, height: number, fit: ClipFit): Promise<Blob> {
  const canvas = document.createElement('canvas');
  drawFrame(canvas, img, width, height, fit);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('No se pudo preparar la imagen.');
  return blob;
}
