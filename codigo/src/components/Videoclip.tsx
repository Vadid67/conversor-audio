/** Pestaña «Videoclip»: una canción + un vídeo o una foto → un MP4. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_CLIP, CLIP_DIR, copiesVideo, drawFrame, framePng, frameSize, planClip, probeClip, runClip, type ClipFit, type ClipFrame, type ClipOptions, type ClipPlan, type ClipVideo } from '../lib/clip';
import { CancelledError, converter, prober } from '../lib/engine';
import { probeFile } from '../lib/pipeline';
import type { MediaInfo } from '../lib/probe';
import { baseName, extension, formatBytes, formatTime, safeFileName } from '../lib/util';
import { Icon } from './Icon';
import { Field, Note, Range, Section, Segmented, Toggle } from './ui';

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'avif'];
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', '3gp', 'mts', 'm2ts', 'mpg', 'mpeg', 'flv', 'ogv', 'ts'];
const SONG_ACCEPT = 'audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.wma,.aif,.aiff';
const PICTURE_ACCEPT = `video/*,image/*,${[...VIDEO_EXT, ...IMAGE_EXT].map((e) => `.${e}`).join(',')}`;

const isImageFile = (f: File) => f.type.startsWith('image/') || IMAGE_EXT.includes(extension(f.name));
const isVideoFile = (f: File) => f.type.startsWith('video/') || VIDEO_EXT.includes(extension(f.name));
const safeExt = (name: string) => extension(name).replace(/[^a-z0-9]/g, '') || 'bin';

interface SongPick {
  id: number;
  file: File;
  url: string;
  info?: MediaInfo;
  error?: string;
}

interface PicturePick {
  id: number;
  kind: 'video' | 'image';
  file: File;
  url: string;
  video?: ClipVideo;
  image?: ImageBitmap;
  error?: string;
}

export interface ClipResult {
  blob: Blob;
  name: string;
  url: string;
}

type Notify = (text: string, kind?: 'info' | 'ok' | 'warn') => void;

export type Videoclip = ReturnType<typeof useVideoclip>;

export function useVideoclip(notify: Notify) {
  const [song, setSong] = useState<SongPick | null>(null);
  const [picture, setPicture] = useState<PicturePick | null>(null);
  const [opts, setOpts] = useState<ClipOptions>(DEFAULT_CLIP);
  const [working, setWorking] = useState<{ fraction: number; stage: string } | null>(null);
  const [result, setResult] = useState<ClipResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const cancelled = useRef(false);

  const change = useCallback((patch: Partial<ClipOptions>) => setOpts((o) => ({ ...o, ...patch })), []);

  const dropResult = useCallback(() => {
    setError(null);
    setResult((r) => {
      if (r) URL.revokeObjectURL(r.url);
      return null;
    });
  }, []);

  const pickSong = useCallback(
    async (file: File) => {
      const id = ++seq.current;
      dropResult();
      const url = URL.createObjectURL(file);
      setSong((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { id, file, url };
      });
      const patch = (p: Partial<SongPick>) => setSong((s) => (s?.id === id ? { ...s, ...p } : s));
      try {
        patch({ info: await probeFile(prober, file, file.name) });
      } catch (e) {
        patch({ error: e instanceof Error ? e.message : String(e) });
      }
    },
    [dropResult],
  );

  const pickPicture = useCallback(
    async (file: File) => {
      const id = ++seq.current;
      dropResult();
      const kind = isImageFile(file) ? 'image' : 'video';
      const url = URL.createObjectURL(file);
      // Una foto sale en Full HD sin esperas; un vídeo que haya que rehacer tarda la mitad en HD.
      change({ size: kind === 'image' ? 1080 : 720 });
      setPicture((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { id, kind, file, url };
      });
      const patch = (p: Partial<PicturePick>) => setPicture((s) => (s?.id === id ? { ...s, ...p } : s));
      try {
        if (kind === 'image') patch({ image: await createImageBitmap(file, { imageOrientation: 'from-image' }) });
        else patch({ video: await probeClip(prober, file, safeExt(file.name)) });
      } catch (e) {
        patch({ error: kind === 'image' ? 'El navegador no puede abrir esta imagen. Prueba con una en JPG o PNG.' : e instanceof Error ? e.message : String(e) });
      }
    },
    [change, dropResult],
  );

  /** Archivos soltados en la ventana: cada uno va a su hueco. */
  const add = useCallback(
    (files: File[]) => {
      const picturePick = files.find((f) => isImageFile(f) || isVideoFile(f));
      const songPick = files.find((f) => f !== picturePick && (f.type.startsWith('audio/') || (!isImageFile(f) && !isVideoFile(f))));
      if (picturePick) void pickPicture(picturePick);
      if (songPick) void pickSong(songPick);
      if (files.length && !picturePick && !songPick) notify('Ese archivo no es de audio, vídeo ni imagen.', 'warn');
    },
    [notify, pickPicture, pickSong],
  );

  const songPath = song ? `${CLIP_DIR}/cancion.${safeExt(song.file.name)}` : '';

  const { plan, problem } = useMemo((): { plan: ClipPlan | null; problem: string | null } => {
    const audio = song?.info?.audio[0];
    if (!song?.info || !audio || !picture || (!picture.video && !picture.image)) return { plan: null, problem: null };
    try {
      const chosen = picture.video
        ? ({ kind: 'video', path: `${CLIP_DIR}/video.${safeExt(picture.file.name)}`, info: picture.video } as const)
        : ({ kind: 'image', path: `${CLIP_DIR}/fondo.png`, ...frameSize(opts.frame, opts.size, picture.image!) } as const);
      return { plan: planClip({ picture: chosen, song: { duration: song.info.duration ?? 0, codec: audio.codec }, songPath, opts }), problem: null };
    } catch (e) {
      return { plan: null, problem: e instanceof Error ? e.message : String(e) };
    }
  }, [song, picture, opts, songPath]);

  const make = useCallback(async () => {
    if (!plan || !song || !picture) return;
    cancelled.current = false;
    dropResult();
    setWorking({ fraction: 0, stage: 'Preparando' });
    try {
      const inputs = [
        { name: songPath.slice(CLIP_DIR.length + 1), data: song.file as Blob },
        picture.image
          ? { name: 'fondo.png', data: await framePng(picture.image, plan.width, plan.height, opts.fit) }
          : { name: `video.${safeExt(picture.file.name)}`, data: picture.file as Blob },
      ];
      let last = 0;
      const blob = await runClip(converter, inputs, plan, (fraction, stage) => {
        const now = performance.now();
        if (now - last < 120 && fraction < 1) return;
        last = now;
        setWorking({ fraction, stage });
      });
      setResult({ blob, name: `${safeFileName(baseName(song.file.name))} - videoclip.mp4`, url: URL.createObjectURL(blob) });
      notify('Videoclip listo: ya puedes descargarlo.', 'ok');
    } catch (e) {
      if (cancelled.current || e instanceof CancelledError) notify('Videoclip cancelado.', 'warn');
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(null);
      // Suelta la memoria que haya ocupado el vídeo.
      if (!cancelled.current) void converter.fresh().catch(() => undefined);
    }
  }, [plan, song, picture, songPath, opts.fit, dropResult, notify]);

  const cancel = useCallback(() => {
    cancelled.current = true;
    converter.terminate();
    converter.load().catch(() => undefined);
  }, []);

  return { song, picture, opts, change, pickSong, pickPicture, add, plan, problem, make, cancel, working, result, error };
}

/* ---------- Ajustes (panel lateral) ---------- */

export function ClipPanel({ clip }: { clip: Videoclip }) {
  const { opts, change, picture } = clip;
  const video = picture?.video;
  const redo = !video || !copiesVideo(opts, video);
  return (
    <div className="panel-stack">
      <Section title="La canción" icon="music">
        <Field label="Empezar la canción desde" hint="Para saltarte la entrada. Ejemplo: 0:30">
          <input className="input" inputMode="decimal" placeholder="0:00" value={opts.songStart} onChange={(e) => change({ songStart: e.target.value })} />
        </Field>
        <Field label="Que empiece a sonar en el segundo" hint="Para cuadrarla con la imagen. Ejemplo: 2,5">
          <input className="input" inputMode="decimal" placeholder="0" value={opts.songDelay} onChange={(e) => change({ songDelay: e.target.value })} />
        </Field>
        <Toggle checked={opts.fade} onChange={(fade) => change({ fade })} label="Entrada y salida suaves" hint="El sonido sube al empezar y baja al terminar." />
      </Section>

      <Section title={picture?.kind === 'image' ? 'La imagen' : 'El vídeo'} icon={picture?.kind === 'image' ? 'image' : 'film'}>
        {picture?.kind === 'video' && (
          <Field label="¿Cuánto dura el videoclip?">
            <Segmented
              value={opts.length}
              onChange={(length) => change({ length })}
              options={[
                { value: 'song', label: 'Lo que la canción' },
                { value: 'video', label: 'Lo que el vídeo' },
              ]}
            />
          </Field>
        )}
        {video?.hasAudio && (
          <Field label="Sonido que ya tiene el vídeo">
            <Segmented
              value={opts.videoSound}
              onChange={(videoSound) => change({ videoSound })}
              options={[
                { value: 'remove', label: 'Quitarlo' },
                { value: 'mix', label: 'Dejarlo de fondo' },
              ]}
            />
          </Field>
        )}
        {video?.hasAudio && opts.videoSound === 'mix' && (
          <Field label="Volumen del fondo">
            <Range value={opts.videoVolume} min={5} max={100} step={5} onChange={(videoVolume) => change({ videoVolume })} display={`${opts.videoVolume} %`} ariaLabel="Volumen del sonido del vídeo" />
          </Field>
        )}
        {redo ? (
          <Field label="Calidad de imagen">
            <Segmented
              value={opts.size}
              onChange={(size) => change({ size })}
              options={[
                { value: 720, label: 'HD 720p' },
                { value: 1080, label: 'Full HD 1080p' },
              ]}
            />
          </Field>
        ) : (
          <Note kind="ok">La imagen de tu vídeo se copia tal cual: no pierde calidad y tarda muy poco.</Note>
        )}
      </Section>
    </div>
  );
}

/* ---------- Zona de trabajo ---------- */

function Slot({
  n,
  title,
  help,
  icon,
  accept,
  file,
  detail,
  error,
  disabled,
  onFile,
  children,
}: {
  n: number;
  title: string;
  help: string;
  icon: string;
  accept: string;
  file?: File;
  detail: ReactNode;
  error?: string;
  disabled: boolean;
  onFile: (f: File) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <section className={`clip-slot${file ? ' full' : ''}`}>
      <header>
        <span className="clip-num">{n}</span>
        <h3>{title}</h3>
      </header>
      {file ? (
        <>
          <div className="clip-file">
            <Icon name={icon} size={20} />
            <div>
              <b>{file.name}</b>
              <span>{detail}</span>
            </div>
          </div>
          {children}
          {error && <Note kind="error">{error}</Note>}
          <button type="button" className="btn small" disabled={disabled} onClick={() => input.current?.click()}>
            <Icon name="refresh" size={14} /> Cambiar
          </button>
        </>
      ) : (
        <>
          <p>{help}</p>
          <button type="button" className="btn primary big" disabled={disabled} onClick={() => input.current?.click()}>
            <Icon name="plus" size={18} /> Elegir
          </button>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        data-slot={n}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </section>
  );
}

const FRAMES: { value: ClipFrame; label: string; hint: string; shape: string }[] = [
  { value: 'original', label: 'Como está', hint: 'La misma forma', shape: 'free' },
  { value: 'horizontal', label: 'Horizontal', hint: 'YouTube', shape: 'h' },
  { value: 'vertical', label: 'Vertical', hint: 'TikTok · Reels', shape: 'v' },
  { value: 'square', label: 'Cuadrado', hint: 'Instagram', shape: 's' },
];

/** Cómo quedará: la foto compuesta de verdad, o el vídeo encajado en el formato elegido. */
function Preview({ clip }: { clip: Videoclip }) {
  const { picture, opts } = clip;
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = picture?.image;
  const video = picture?.video;
  const size = image ? frameSize(opts.frame, opts.size, image) : video ? frameSize(opts.frame, 720, video) : null;

  useEffect(() => {
    if (image && canvas.current) {
      const s = frameSize(opts.frame, 540, image);
      drawFrame(canvas.current, image, s.width, s.height, opts.fit);
    }
  }, [image, opts.frame, opts.fit]);

  if (!picture || !size) return null;
  return (
    <figure className="clip-preview">
      <div className="clip-screen" style={{ aspectRatio: `${size.width} / ${size.height}`, width: `min(100%, ${Math.round((320 * size.width) / size.height)}px)` }}>
        {image ? <canvas ref={canvas} /> : <video key={picture.url} src={picture.url} controls muted playsInline style={{ objectFit: opts.frame !== 'original' && opts.fit === 'crop' ? 'cover' : 'contain' }} />}
      </div>
      <figcaption>
        Así se verá
        {video && opts.frame !== 'original' && opts.fit === 'blur' ? ' (los bordes negros saldrán con el fondo difuminado)' : ''}
      </figcaption>
    </figure>
  );
}

export function ClipStage({ clip, busy, engineBad, onDownload }: { clip: Videoclip; busy: boolean; engineBad: boolean; onDownload: (blob: Blob, name: string) => void }) {
  const { song, picture, opts, change, plan, problem, working, result, error } = clip;
  const locked = !!working;
  const heavy = (picture?.file.size ?? 0) > 500 * 1024 * 1024;
  return (
    <div className="clip">
      <div className="clip-title">
        <h2>Crea tu videoclip</h2>
        <p>Pon tu canción sobre un videoclip o una foto y llévate un MP4 para YouTube, TikTok o Instagram.</p>
      </div>

      <div className="clip-slots">
        <Slot n={1} title="La canción" help="MP3, WAV, M4A, FLAC…" icon="music" accept={SONG_ACCEPT} file={song?.file} error={song?.error} disabled={locked} onFile={(f) => void clip.pickSong(f)} detail={song?.info ? `${formatTime(song.info.duration)} · ${formatBytes(song.file.size)}` : song?.error ? '' : 'Leyendo…'}>
          {song && <audio className="clip-audio" key={song.url} src={song.url} controls preload="metadata" />}
        </Slot>
        <Slot
          n={2}
          title="El videoclip o una foto"
          help="Un vídeo del móvil o la portada de la canción."
          icon={picture?.kind === 'image' ? 'image' : 'film'}
          accept={PICTURE_ACCEPT}
          file={picture?.file}
          error={picture?.error}
          disabled={locked}
          onFile={(f) => void clip.pickPicture(f)}
          detail={
            picture?.video
              ? `${formatTime(picture.video.duration)} · ${picture.video.width}×${picture.video.height} · ${formatBytes(picture.file.size)}`
              : picture?.image
                ? `Foto · ${picture.image.width}×${picture.image.height}`
                : picture?.error
                  ? ''
                  : 'Leyendo…'
          }
        />
      </div>

      <section className="clip-format">
        <header>
          <span className="clip-num">3</span>
          <h3>¿Para dónde es?</h3>
        </header>
        <div className="clip-frames" role="radiogroup" aria-label="Forma de la pantalla">
          {FRAMES.map((f) => (
            <button key={f.value} type="button" role="radio" aria-checked={opts.frame === f.value} className={opts.frame === f.value ? 'on' : ''} disabled={locked} onClick={() => change({ frame: f.value })}>
              <i className={`shape ${f.shape}`} aria-hidden="true" />
              <b>{f.label}</b>
              <span>{f.hint}</span>
            </button>
          ))}
        </div>
        {opts.frame !== 'original' && (
          <Field label="Si la imagen no llena la pantalla">
            <Segmented<ClipFit>
              value={opts.fit}
              onChange={(fit) => change({ fit })}
              options={[
                { value: 'blur', label: 'Difuminado' },
                { value: 'crop', label: 'Recortar' },
                { value: 'bars', label: 'Bordes negros' },
              ]}
            />
          </Field>
        )}
        <Preview clip={clip} />
      </section>

      <section className="clip-go">
        {problem && <Note kind="warn">{problem}</Note>}
        {plan?.notes.map((n) => <Note key={n}>{n}</Note>)}
        {plan?.warnings.map((n) => (
          <Note key={n} kind="warn">
            {n}
          </Note>
        ))}
        {heavy && <Note kind="warn">El vídeo pesa mucho: puede no caber en la memoria del navegador, sobre todo en el móvil.</Note>}
        {error && <Note kind="error">{error}</Note>}
        {working ? (
          <>
            <div className="overall" role="progressbar" aria-valuenow={Math.round(working.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="overall-bar" style={{ width: `${working.fraction * 100}%` }} />
              <span>
                {working.stage} · {Math.round(working.fraction * 100)} %
              </span>
            </div>
            <button type="button" className="btn danger" onClick={clip.cancel}>
              <Icon name="stop" size={14} /> Cancelar
            </button>
          </>
        ) : (
          <button type="button" className="btn primary big clip-make" disabled={!plan || busy || engineBad} onClick={() => void clip.make()}>
            <Icon name="film" size={18} /> Crear videoclip MP4
          </button>
        )}
        <p className="clip-sum">
          {plan
            ? `Durará ${formatTime(plan.seconds)} · ${plan.width}×${plan.height}`
            : busy
              ? 'Espera a que termine la conversión en marcha.'
              : !song || !picture
                ? 'Elige la canción y el vídeo o la foto.'
                : ''}
        </p>
      </section>

      {result && (
        <section className="clip-result">
          <h3>
            <Icon name="check" size={18} /> Tu videoclip está listo
          </h3>
          <video src={result.url} controls playsInline />
          <p>
            <b>{result.name}</b> · {formatBytes(result.blob.size)}
          </p>
          <button type="button" className="btn primary big" onClick={() => onDownload(result.blob, result.name)}>
            <Icon name="download" size={18} /> Descargar MP4
          </button>
        </section>
      )}
    </div>
  );
}
