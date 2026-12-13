import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { CompressPanel } from './components/CompressPanel';
import { ConvertPanel, qualityWord, type CoverPick } from './components/ConvertPanel';
import { FileRow } from './components/FileRow';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';
import { ClipPanel, ClipStage, useVideoclip } from './components/Videoclip';
import { compressSettings } from './lib/compress';
import { CancelledError, converter, prober, type EngineState } from './lib/engine';
import { planJob, type Plan } from './lib/plan';
import { convertFile, probeFile } from './lib/pipeline';
import type { FileOverrides, Settings } from './lib/settings';
import { loadStored, saveStored } from './lib/storage';
import { extension, formatBytes, formatChange, formatChannels, formatRate, uid } from './lib/util';
import { isEmbedded, prepareSaving, saveBlob } from './lib/save';
import { makeZip } from './lib/zip';
import type { FileItem, RowView } from './types';

const MEDIA_EXT = new Set(
  'mp3 mp2 mp1 mpa wav wave bwf rf64 flac ogg oga opus m4a m4b m4r m4p aac adts wma asf aif aiff aifc caf amr awb ac3 eac3 ec3 dts mka mkv mp4 m4v mov qt webm weba avi wmv flv 3gp 3g2 ts mts m2ts mpg mpeg vob ogv ape wv tta tak au snd voc w64 spx gsm ra rm mpc mid'.split(
    ' ',
  ),
);
const ACCEPT = `audio/*,video/*,${[...MEDIA_EXT].map((e) => `.${e}`).join(',')}`;

function isMedia(f: File): boolean {
  return f.type.startsWith('audio/') || f.type.startsWith('video/') || MEDIA_EXT.has(extension(f.name));
}

/** Archivos soltados, entrando en las carpetas. */
async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items]
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return [...dt.files];
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      out.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)));
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

function describePlan(plan: Plan): string {
  const f = plan.format;
  if (plan.copy) return `Sin recodificar (.${plan.ext})`;
  const parts = [f.label];
  if (plan.vbrQuality != null && f.vbr) parts.push(`${f.vbr.name(plan.vbrQuality)} ≈ ${f.vbr.kbps[plan.vbrQuality - f.vbr.min]} kbps`);
  else if (plan.bitrate) parts.push(`${plan.bitrate} kbps ${qualityWord(f.id, plan.bitrate).toLowerCase()}`.trim());
  if (plan.pcm) parts.push(plan.pcm.label.replace(/ \(.*\)/, ''));
  if (plan.bitDepth) parts.push(`${plan.bitDepth} bits`);
  if (plan.outRate) parts.push(formatRate(plan.outRate));
  if (plan.outChannels) parts.push(formatChannels(plan.outChannels));
  if (plan.effects.length) parts.push(`+ ${plan.effects.length} efecto${plan.effects.length > 1 ? 's' : ''}`);
  return parts.join(' · ');
}

type DirHandle = {
  name: string;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>;
};

async function freeName(dir: DirHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      await dir.getFileHandle(candidate);
    } catch {
      return candidate;
    }
  }
  return `${stem} (${Date.now()})${ext}`;
}

export function App() {
  const initial = useMemo(loadStored, []);
  const [settings, setSettings] = useState<Settings>(initial.settings);
  const [compress, setCompress] = useState(initial.compress);
  const [tab, setTab] = useState(initial.tab);
  const [presets, setPresets] = useState(initial.presets);
  const [theme, setTheme] = useState(initial.theme);
  const [files, setFiles] = useState<FileItem[]>([]);
  const filesRef = useRef(files);
  filesRef.current = files;
  const [running, setRunning] = useState(false);
  const cancelRef = useRef(false);
  const [cover, setCover] = useState<CoverPick | null>(null);
  const [engine, setEngine] = useState<{ state: EngineState; progress: number }>({ state: converter.state, progress: converter.progress });
  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'ok' | 'warn' } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [playing, setPlaying] = useState<{ id: string; which: 'src' | 'out' } | null>(null);
  const [zipping, setZipping] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const toastTimer = useRef<number>(0);

  useEffect(() => saveStored({ settings, compress, tab, presets, theme }), [settings, compress, tab, presets, theme]);
  // Dentro de un visor de Claude, prepara la función de descargas (en otros sitios no hace nada).
  const [hostSaving, setHostSaving] = useState(false);
  useEffect(() => prepareSaving(() => setHostSaving(true)), []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const off = converter.subscribe((state, progress) => setEngine({ state, progress }));
    converter.load().catch(() => undefined);
    return () => {
      off();
    };
  }, []);

  // Si suena el reproductor de un detalle, se para el general.
  useEffect(() => {
    const onPlay = (e: Event) => {
      if (player.current && e.target !== player.current && !player.current.paused) {
        player.current.pause();
        setPlaying(null);
      }
    };
    document.addEventListener('play', onPlay, true);
    return () => document.removeEventListener('play', onPlay, true);
  }, []);

  const showToast = useCallback((text: string, kind: 'info' | 'ok' | 'warn' = 'info') => {
    setToast({ text, kind });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const clip = useVideoclip(showToast);

  // Aviso antes de cerrar si hay trabajo sin descargar.
  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (running || clip.working || clip.result || filesRef.current.some((f) => f.status === 'done')) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [running, clip.working, clip.result]);

  const update = useCallback((id: string, patch: Partial<FileItem>) => {
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  }, []);

  const addFiles = useCallback(
    (list: File[]) => {
      const accepted = list.filter(isMedia);
      const ignored = list.length - accepted.length;
      const known = new Set(filesRef.current.map((f) => `${f.file.name}|${f.file.size}|${f.file.lastModified}`));
      const fresh = accepted.filter((f) => !known.has(`${f.name}|${f.size}|${f.lastModified}`));
      const repeated = accepted.length - fresh.length;
      const items: FileItem[] = fresh.map((file) => ({
        id: uid('f'),
        file,
        status: 'reading',
        overrides: {},
        progress: 0,
        srcUrl: URL.createObjectURL(file),
        expanded: false,
      }));
      const msgs: string[] = [];
      if (ignored) msgs.push(`${ignored} archivo${ignored > 1 ? 's' : ''} no ${ignored > 1 ? 'son' : 'es'} de audio ni vídeo`);
      if (repeated) msgs.push(`${repeated} ya estaba${repeated > 1 ? 'n' : ''} en la lista`);
      if (msgs.length) showToast(`Se han dejado fuera: ${msgs.join(' y ')}.`, 'warn');
      if (!items.length) return;
      setFiles((prev) => [...prev, ...items]);
      for (const it of items) {
        probeFile(prober, it.file, it.file.name)
          .then((info) => update(it.id, { status: 'ready', info }))
          .catch((e) => update(it.id, { status: 'invalid', error: e instanceof Error ? e.message : String(e) }));
      }
    },
    [showToast, update],
  );

  /** Ajustes que se usan para un archivo según la pestaña. */
  const effective = useCallback(
    (item: FileItem): { settings: Settings; summary?: string; notes: string[] } => {
      if (tab !== 'compress' || !item.info) return { settings, notes: [] };
      const c = compressSettings(settings, item.info, item.file.size, compress, item.overrides.track ?? 0);
      return { settings: c.settings, summary: c.summary, notes: c.notes };
    },
    [tab, settings, compress],
  );

  const views = useMemo(() => {
    const map = new Map<string, RowView>();
    for (const f of files) {
      if (!f.info) continue;
      try {
        const e = effective(f);
        const plan = planJob({ settings: e.settings, info: f.info, fileName: f.file.name, fileSize: f.file.size, overrides: f.overrides, coverImage: !!cover });
        map.set(f.id, {
          summary: e.summary ? `${e.summary}${plan.effects.length ? ` · + ${plan.effects.length} efectos` : ''}` : describePlan(plan),
          estimate: plan.estimate,
          notes: [...e.notes, ...plan.notes],
          warnings: plan.warnings,
        });
      } catch {
        /* un archivo raro no debe romper la lista */
      }
    }
    return map;
  }, [files, effective, cover]);

  const ready = files.filter((f) => f.info && ['ready', 'done', 'failed', 'cancelled'].includes(f.status));
  const doneFiles = files.filter((f) => f.status === 'done' && f.result);
  const totals = useMemo(() => {
    let before = 0;
    let after = 0;
    let count = 0;
    for (const f of files) {
      const v = views.get(f.id);
      if (!f.info || !v || v.estimate == null) continue;
      before += f.file.size;
      after += v.estimate;
      count++;
    }
    return { before, after, files: count };
  }, [files, views]);

  const runQueue = async (onlyId?: string) => {
    if (running || clip.working) return;
    const list = filesRef.current.filter((f) => f.info && (onlyId ? f.id === onlyId : ['ready', 'done', 'failed', 'cancelled'].includes(f.status)));
    if (!list.length) return;
    cancelRef.current = false;
    setRunning(true);
    const ids = new Set(list.map((f) => f.id));
    setFiles((prev) => prev.map((f) => (ids.has(f.id) ? { ...f, status: 'waiting', progress: 0, error: undefined } : f)));
    const used = new Set(
      filesRef.current.filter((f) => f.result && !ids.has(f.id)).map((f) => f.result!.name.toLowerCase()),
    );
    const coverImage = cover ? { data: cover.data, type: cover.type, name: cover.name } : null;
    let ok = 0;
    let failed = 0;
    for (const item of list) {
      if (cancelRef.current) break;
      const current = filesRef.current.find((f) => f.id === item.id);
      if (!current?.info) continue;
      const { settings: s } = effective(current);
      update(item.id, { status: 'working', progress: 0, stage: 'Preparando' });
      let last = 0;
      try {
        const res = await convertFile(
          converter,
          {
            file: current.file,
            fileName: current.file.name,
            info: current.info,
            settings: s,
            overrides: current.overrides,
            index: filesRef.current.findIndex((f) => f.id === item.id),
            coverImage,
            usedNames: used,
          },
          (p, stage) => {
            const now = performance.now();
            if (now - last < 100 && p < 1) return;
            last = now;
            update(item.id, { progress: p, stage });
          },
        );
        const old = filesRef.current.find((f) => f.id === item.id)?.result;
        if (old) URL.revokeObjectURL(old.url);
        update(item.id, {
          status: 'done',
          progress: 1,
          result: { blob: res.blob, name: res.name, url: URL.createObjectURL(res.blob), seconds: res.seconds, notes: res.notes },
        });
        ok++;
      } catch (e) {
        if (cancelRef.current || e instanceof CancelledError) {
          update(item.id, { status: 'cancelled', progress: 0 });
          break;
        }
        update(item.id, { status: 'failed', error: e instanceof Error ? e.message : String(e) });
        failed++;
      }
    }
    setFiles((prev) => prev.map((f) => (f.status === 'waiting' ? { ...f, status: f.result ? 'done' : 'ready' } : f)));
    setRunning(false);
    if (cancelRef.current) showToast('Conversión cancelada.', 'warn');
    else if (failed) showToast(`${ok} terminado${ok === 1 ? '' : 's'} y ${failed} con error.`, 'warn');
    else if (ok) showToast(ok === 1 ? 'Listo: ya puedes descargarlo.' : `Listos los ${ok} archivos.`, 'ok');
  };

  const cancel = () => {
    cancelRef.current = true;
    converter.terminate();
    converter.load().catch(() => undefined);
  };

  const removeFile = (id: string) => {
    const f = filesRef.current.find((x) => x.id === id);
    if (!f) return;
    if (playing?.id === id) {
      player.current?.pause();
      setPlaying(null);
    }
    URL.revokeObjectURL(f.srcUrl);
    if (f.result) URL.revokeObjectURL(f.result.url);
    setFiles((prev) => prev.filter((x) => x.id !== id));
  };

  const clearAll = () => {
    if (running) return;
    player.current?.pause();
    setPlaying(null);
    for (const f of filesRef.current) {
      URL.revokeObjectURL(f.srcUrl);
      if (f.result) URL.revokeObjectURL(f.result.url);
    }
    setFiles([]);
  };

  const play = (item: FileItem, which: 'src' | 'out') => {
    const el = (player.current ??= new Audio());
    if (playing?.id === item.id && playing.which === which && !el.paused) {
      el.pause();
      setPlaying(null);
      return;
    }
    document.querySelectorAll('audio').forEach((a) => a.pause());
    el.src = which === 'src' ? item.srcUrl : item.result!.url;
    el.onended = () => setPlaying(null);
    el.play().then(
      () => setPlaying({ id: item.id, which }),
      () => {
        setPlaying(null);
        showToast('El navegador no sabe reproducir este formato (se puede convertir igual).', 'warn');
      },
    );
  };

  /** Guarda un archivo (enlace de descarga, o la función de descargas si la página está en un visor). */
  const saveOne = useCallback(
    async (blob: Blob, name: string) => {
      const r = await saveBlob(blob, name);
      if (r.message) showToast(r.message, 'warn');
      else if (r.ok && r.zipped) showToast('Este formato no se puede guardar suelto desde aquí: se ha guardado dentro de un ZIP.', 'info');
    },
    [showToast],
  );

  const downloadAll = async () => {
    if (doneFiles.length === 1) {
      await saveOne(doneFiles[0].result!.blob, doneFiles[0].result!.name);
      return;
    }
    setZipping(true);
    try {
      const entries = await Promise.all(
        doneFiles.map(async (f) => ({ name: f.result!.name, data: new Uint8Array(await f.result!.blob.arrayBuffer()) })),
      );
      await saveOne(makeZip(entries), `Audios ${tab === 'compress' ? 'comprimidos' : 'convertidos'}.zip`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'warn');
    } finally {
      setZipping(false);
    }
  };

  // Dentro de un visor (marco aislado) no se puede elegir carpeta: se descarga con su función.
  const canPickFolder = !isEmbedded() && !hostSaving && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  const saveToFolder = async () => {
    try {
      const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
      const dir = await picker({ mode: 'readwrite', id: 'conversor-audio', startIn: 'music' });
      let n = 0;
      for (const f of doneFiles) {
        const name = await freeName(dir, f.result!.name);
        const handle = await dir.getFileHandle(name, { create: true });
        const w = await handle.createWritable();
        await w.write(f.result!.blob);
        await w.close();
        n++;
      }
      showToast(`Guardado${n === 1 ? '' : 's'} ${n} archivo${n === 1 ? '' : 's'} en la carpeta «${dir.name}».`, 'ok');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      showToast(`No se pudo guardar: ${e instanceof Error ? e.message : String(e)}`, 'warn');
    }
  };

  const onCover = async (file: File | null) => {
    if (cover) URL.revokeObjectURL(cover.url);
    if (!file) return setCover(null);
    setCover({ url: URL.createObjectURL(file), name: file.name, type: file.type, data: new Uint8Array(await file.arrayBuffer()) });
  };

  // ---- Arrastrar y soltar en toda la ventana ----
  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepth.current++;
    setDragOver(true);
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragOver(false);
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    const dropped = await filesFromDrop(e.dataTransfer);
    if (tab === 'clip') {
      if (!clip.working) clip.add(dropped);
    } else addFiles(dropped);
  };

  const working = files.filter((f) => f.status === 'working' || f.status === 'waiting');
  const overall = running
    ? (() => {
        const batch = files.filter((f) => ['working', 'waiting', 'done', 'failed', 'cancelled'].includes(f.status));
        const total = batch.length || 1;
        const finished = batch.filter((f) => f.status !== 'working' && f.status !== 'waiting').length;
        const cur = files.find((f) => f.status === 'working')?.progress ?? 0;
        return Math.min(1, (finished + cur) / total);
      })()
    : 0;
  const engineBad = engine.state === 'error';
  const actionWord = tab === 'compress' ? 'Comprimir' : 'Convertir';

  return (
    <div className="app" onDragEnter={onDragEnter} onDragOver={(e) => e.preventDefault()} onDragLeave={onDragLeave} onDrop={onDrop}>
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="30" height="30">
              <rect width="32" height="32" rx="9" fill="var(--accent)" />
              <path d="M7 16h2M11 11v10M15 7v18M19 12v8M23 9.5v13M25.5 16h0" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <h1>Conversor de Audio</h1>
            <span className="brand-sub">Convierte y comprime en tu ordenador · nada se sube a internet</span>
          </div>
        </div>
        <div className="top-actions">
          <div className={`engine e-${engine.state}`} title="El motor es ffmpeg funcionando dentro del navegador">
            {engine.state === 'loading' && (
              <>
                <span className="spinner small" /> Preparando el motor · {Math.round(engine.progress * 100)} %
              </>
            )}
            {engine.state === 'ready' && (
              <>
                <span className="dot" /> Motor listo
              </>
            )}
            {engine.state === 'idle' && (
              <>
                <span className="dot" /> Motor en espera
              </>
            )}
            {engine.state === 'error' && (
              <>
                <Icon name="alert" size={14} /> No se pudo cargar el motor
                <button type="button" className="link-btn" onClick={() => converter.load().catch(() => undefined)}>
                  Reintentar
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            title={theme === 'auto' ? 'Tema: automático' : theme === 'dark' ? 'Tema: oscuro' : 'Tema: claro'}
            aria-label="Cambiar el tema"
            onClick={() => setTheme(theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto')}
          >
            <Icon name={theme === 'auto' ? 'monitor' : theme === 'dark' ? 'moon' : 'sun'} size={18} />
          </button>
          <button type="button" className="btn ghost" onClick={() => setHelpOpen(true)}>
            <Icon name="help" size={17} /> Ayuda
          </button>
        </div>
      </header>

      <main className={`layout${tab === 'clip' ? ' is-clip' : ''}`}>
        <aside className="side" aria-label="Ajustes">
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'convert'} className={tab === 'convert' ? 'on' : ''} onClick={() => setTab('convert')}>
              <Icon name="convert" size={17} /> Convertir
            </button>
            <button type="button" role="tab" aria-selected={tab === 'compress'} className={tab === 'compress' ? 'on' : ''} onClick={() => setTab('compress')}>
              <Icon name="compress" size={17} /> Comprimir
            </button>
            <button type="button" role="tab" aria-selected={tab === 'clip'} className={tab === 'clip' ? 'on' : ''} onClick={() => setTab('clip')}>
              <Icon name="film" size={17} /> Videoclip
            </button>
          </div>
          <div className="side-scroll">
            {tab === 'clip' ? (
              <ClipPanel clip={clip} />
            ) : tab === 'convert' ? (
              <ConvertPanel
                settings={settings}
                onChange={setSettings}
                presets={presets}
                onPresetsChange={setPresets}
                cover={cover}
                onCover={onCover}
                sampleName={files[0]?.file.name ?? null}
              />
            ) : (
              <CompressPanel opts={compress} onChange={setCompress} settings={settings} onSettings={setSettings} totals={totals} />
            )}
          </div>
        </aside>

        <section className="work" aria-label="Archivos">
          {tab === 'clip' ? (
            <ClipStage clip={clip} busy={running} engineBad={engineBad} onDownload={(blob, name) => void saveOne(blob, name)} />
          ) : files.length === 0 ? (
            <div className="dropzone">
              <div className="drop-art" aria-hidden="true">
                <Icon name="upload" size={34} />
              </div>
              <h2>Arrastra aquí tus audios o vídeos</h2>
              <p>MP3, WAV, FLAC, M4A, OGG, Opus, WMA, AIFF, AMR, AC3… y el sonido de cualquier vídeo (MP4, MKV, MOV, AVI…).</p>
              <div className="drop-buttons">
                <button type="button" className="btn primary big" onClick={() => fileInput.current?.click()}>
                  <Icon name="plus" size={18} /> Elegir archivos
                </button>
                <button type="button" className="btn big" onClick={() => dirInput.current?.click()}>
                  <Icon name="folder" size={18} /> Elegir una carpeta
                </button>
              </div>
              <ul className="drop-points">
                <li>
                  <Icon name="check" size={15} /> 14 formatos y todos sus ajustes
                </li>
                <li>
                  <Icon name="check" size={15} /> Comprime por calidad o a un tamaño exacto
                </li>
                <li>
                  <Icon name="check" size={15} /> Recorta, iguala el volumen y limpia el sonido
                </li>
                <li>
                  <Icon name="check" size={15} /> Privado: los archivos no salen del ordenador
                </li>
              </ul>
            </div>
          ) : (
            <>
              <div className="toolbar">
                <div className="toolbar-info">
                  <b>
                    {files.length} archivo{files.length === 1 ? '' : 's'}
                  </b>
                  <span>
                    {formatBytes(files.reduce((n, f) => n + f.file.size, 0))}
                    {totals.files > 0 && (
                      <>
                        {' '}
                        → ≈ {formatBytes(totals.after)} <span className={totals.after < totals.before ? 'down' : 'up'}>{formatChange(totals.before, totals.after)}</span>
                      </>
                    )}
                  </span>
                </div>
                <div className="toolbar-actions">
                  {!running && (
                    <>
                      <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
                        <Icon name="plus" size={16} /> Añadir
                      </button>
                      <button type="button" className="btn ghost" onClick={clearAll} title="Quitar todos los archivos de la lista">
                        <Icon name="trash" size={16} /> Vaciar
                      </button>
                    </>
                  )}
                  {running ? (
                    <button type="button" className="btn danger" onClick={cancel}>
                      <Icon name="stop" size={14} /> Cancelar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!ready.length || engineBad || !!clip.working}
                      onClick={() => runQueue()}
                      title={engineBad ? 'El motor no se ha podido cargar' : undefined}
                    >
                      <Icon name={tab === 'compress' ? 'compress' : 'convert'} size={17} /> {actionWord}
                      {ready.length > 1 ? ` ${ready.length} archivos` : ''}
                    </button>
                  )}
                </div>
              </div>
              {running && (
                <div className="overall" role="progressbar" aria-valuenow={Math.round(overall * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="overall-bar" style={{ width: `${overall * 100}%` }} />
                  <span>
                    {working.length > 0 ? `Quedan ${working.length}` : 'Terminando'} · {Math.round(overall * 100)} %
                  </span>
                </div>
              )}
              {doneFiles.length > 0 && !running && (
                <div className="done-bar">
                  <Icon name="check" size={18} />
                  <span>
                    {doneFiles.length} listo{doneFiles.length === 1 ? '' : 's'} ·{' '}
                    {formatBytes(doneFiles.reduce((n, f) => n + f.result!.blob.size, 0))}
                  </span>
                  <div className="done-actions">
                    <button type="button" className="btn primary" onClick={downloadAll} disabled={zipping}>
                      <Icon name={doneFiles.length > 1 ? 'archive' : 'download'} size={16} />{' '}
                      {doneFiles.length > 1 ? (zipping ? 'Preparando el ZIP…' : 'Descargar todo (ZIP)') : 'Descargar'}
                    </button>
                    {canPickFolder && (
                      <button type="button" className="btn" onClick={saveToFolder}>
                        <Icon name="folder" size={16} /> Guardar en una carpeta…
                      </button>
                    )}
                  </div>
                </div>
              )}
              <ul className="rows">
                {files.map((f) => (
                  <FileRow
                    key={f.id}
                    item={f}
                    view={views.get(f.id) ?? null}
                    running={running}
                    playing={playing?.id === f.id ? playing.which : null}
                    onPlay={(w) => play(f, w)}
                    onToggle={() => update(f.id, { expanded: !f.expanded })}
                    onRemove={() => removeFile(f.id)}
                    onConvertOne={() => runQueue(f.id)}
                    onDownload={() => void saveOne(f.result!.blob, f.result!.name)}
                    onOverrides={(o: FileOverrides) => update(f.id, { overrides: o })}
                  />
                ))}
              </ul>
              <button type="button" className="add-more" onClick={() => fileInput.current?.click()}>
                <Icon name="plus" size={16} /> Añadir más archivos o arrastrarlos aquí
              </button>
            </>
          )}
        </section>
      </main>

      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <div>
            <Icon name="upload" size={40} />
            <b>Suelta para añadir</b>
          </div>
        </div>
      )}
      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          <Icon name={toast.kind === 'ok' ? 'check' : toast.kind === 'warn' ? 'alert' : 'info'} size={16} />
          {toast.text}
          <button type="button" className="icon-btn" aria-label="Cerrar aviso" onClick={() => setToast(null)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          addFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <input
        ref={dirInput}
        type="file"
        multiple
        hidden
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          addFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
