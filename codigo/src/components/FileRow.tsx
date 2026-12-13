import { useEffect, useRef, useState } from 'react';
import { effectiveTags, readTag, type AudioStream, type MediaInfo } from '../lib/probe';
import { TAG_LABELS, type FileOverrides, type TagKey } from '../lib/settings';
import { formatBytes, formatChange, formatChannels, formatDuration, formatRate, formatTime, parseTime } from '../lib/util';
import type { FileItem, RowView } from '../types';
import { Icon } from './Icon';
import { Waveform } from './Waveform';

const CODEC_NAMES: Record<string, string> = {
  mp3: 'MP3',
  mp2: 'MP2',
  aac: 'AAC',
  alac: 'ALAC',
  vorbis: 'Vorbis',
  opus: 'Opus',
  flac: 'FLAC',
  wmav1: 'WMA',
  wmav2: 'WMA',
  wmapro: 'WMA Pro',
  wmalossless: 'WMA sin pérdida',
  ac3: 'AC3',
  eac3: 'E-AC3',
  dts: 'DTS',
  amr_nb: 'AMR',
  amr_wb: 'AMR-WB',
  ape: 'APE',
  wavpack: 'WavPack',
  truehd: 'TrueHD',
  pcm_alaw: 'A-law',
  pcm_mulaw: 'µ-law',
};

export function codecName(s: AudioStream): string {
  if (CODEC_NAMES[s.codec]) return CODEC_NAMES[s.codec];
  const pcm = /^pcm_([suf])(\d+)/.exec(s.codec);
  if (pcm) return `PCM ${pcm[2]} bits${pcm[1] === 'f' ? ' flotante' : ''}`;
  if (s.codec.startsWith('adpcm')) return 'ADPCM';
  return s.codec.toUpperCase();
}

export function describeInput(info: MediaInfo, size: number, track = 0): string {
  const a = info.audio[track];
  const parts = [codecName(a)];
  if (a.bitrate ?? info.bitrate) parts.push(`${a.bitrate ?? info.bitrate} kbps`);
  if (a.sampleRate) parts.push(formatRate(a.sampleRate));
  if (a.channels) parts.push(formatChannels(a.channels));
  if (a.bitDepth && !/^(mp3|aac|vorbis|opus)/.test(a.codec)) parts.push(`${a.bitDepth} bits`);
  parts.push(formatDuration(info.duration ?? a.duration));
  parts.push(formatBytes(size));
  return parts.join(' · ');
}

function TimeInput({ value, onChange, placeholder, label }: { value: number | undefined; onChange: (v: number | undefined) => void; placeholder: string; label: string }) {
  const [text, setText] = useState(value != null ? formatTime(value, 2) : '');
  useEffect(() => setText(value != null ? formatTime(value, 2) : ''), [value]);
  const commit = () => {
    if (!text.trim()) return onChange(undefined);
    const t = parseTime(text);
    if (t == null) setText(value != null ? formatTime(value, 2) : '');
    else onChange(t);
  };
  return (
    <label className="time-input">
      <span>{label}</span>
      <input
        className="input mono"
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

interface Props {
  item: FileItem;
  view: RowView | null;
  running: boolean;
  playing: 'src' | 'out' | null;
  onPlay: (which: 'src' | 'out') => void;
  onToggle: () => void;
  onRemove: () => void;
  onConvertOne: () => void;
  onDownload: () => void;
  onOverrides: (o: FileOverrides) => void;
}

export function FileRow({ item, view, running, playing, onPlay, onToggle, onRemove, onConvertOne, onDownload, onOverrides }: Props) {
  const { info, status, result } = item;
  const busy = status === 'working' || status === 'waiting';
  const pct = Math.round(item.progress * 100);
  const isVideo = info?.hasVideo || item.file.type.startsWith('video/');
  const trimmed = item.overrides.trimStart != null || item.overrides.trimEnd != null;
  const fileTags = Object.values(item.overrides.tags ?? {}).some((v) => v?.trim());

  return (
    <li className={`row s-${status}${item.expanded ? ' expanded' : ''}`}>
      <div className="row-main">
        <div className="row-icon" aria-hidden="true">
          {status === 'reading' ? <span className="spinner" /> : <Icon name={isVideo ? 'film' : 'music'} size={20} />}
        </div>
        <div className="row-body">
          <div className="row-name" title={item.file.name}>
            {item.file.name}
            {trimmed && (
              <span className="pill" title="Este archivo se recorta">
                <Icon name="scissors" size={12} /> recortado
              </span>
            )}
            {fileTags && <span className="pill">etiquetas propias</span>}
          </div>
          <div className="row-meta">
            {status === 'reading' && 'Leyendo el archivo…'}
            {status === 'invalid' && <span className="err">{item.error}</span>}
            {info && describeInput(info, item.file.size, item.overrides.track)}
          </div>
          {info && view && status !== 'done' && status !== 'working' && (
            <div className="row-plan">
              <Icon name="convert" size={14} />
              <span>{view.summary}</span>
              {view.estimate != null && (
                <span className="est">
                  ≈ {formatBytes(view.estimate)}{' '}
                  <span className={view.estimate < item.file.size ? 'down' : 'up'}>{formatChange(item.file.size, view.estimate)}</span>
                </span>
              )}
            </div>
          )}
          {view && status !== 'done' && (view.warnings.length > 0 || view.notes.length > 0) && !item.expanded && (
            <div className={`row-note${view.warnings.length ? ' warn' : ''}`}>
              <Icon name={view.warnings.length ? 'alert' : 'info'} size={13} />
              <span>{view.warnings[0] ?? view.notes[0]}</span>
              {view.warnings.length + view.notes.length > 1 && (
                <button type="button" className="link-btn tiny" onClick={onToggle}>
                  +{view.warnings.length + view.notes.length - 1} más
                </button>
              )}
            </div>
          )}
          {status === 'working' && (
            <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="progress-bar" style={{ width: `${pct}%` }} />
              <span className="progress-text">
                {item.stage ?? 'Convirtiendo'} · {pct} %
              </span>
            </div>
          )}
          {status === 'waiting' && <div className="row-meta">En cola…</div>}
          {status === 'failed' && (
            <div className="row-note warn err">
              <Icon name="alert" size={13} />
              <span>{item.error}</span>
            </div>
          )}
          {status === 'cancelled' && <div className="row-meta">Cancelado.</div>}
          {status === 'done' && result && (
            <div className="row-result">
              <Icon name="check" size={15} />
              <span className="res-name" title={result.name}>
                {result.name}
              </span>
              <span className="res-size">
                {formatBytes(result.blob.size)}{' '}
                <span className={result.blob.size < item.file.size ? 'down' : 'up'}>{formatChange(item.file.size, result.blob.size)}</span>
              </span>
              <span className="res-time">{result.seconds < 1 ? '< 1 s' : `${Math.round(result.seconds)} s`}</span>
            </div>
          )}
          {status === 'done' && result && result.notes.length > 0 && !item.expanded && (
            <div className="row-note">
              <Icon name="info" size={13} />
              <span>{result.notes[0]}</span>
              {result.notes.length > 1 && (
                <button type="button" className="link-btn tiny" onClick={onToggle}>
                  +{result.notes.length - 1} más
                </button>
              )}
            </div>
          )}
        </div>
        <div className="row-actions">
          {info && (
            <button type="button" className={`icon-btn${playing === 'src' ? ' on' : ''}`} title="Escuchar el original" aria-label="Escuchar el original" onClick={() => onPlay('src')}>
              <Icon name={playing === 'src' ? 'pause' : 'play'} size={16} />
            </button>
          )}
          {info && (
            <button
              type="button"
              className={`icon-btn${item.expanded ? ' on' : ''}`}
              title="Recortar, etiquetas y detalles"
              aria-label="Recortar, etiquetas y detalles"
              aria-expanded={item.expanded}
              onClick={onToggle}
            >
              <Icon name="scissors" size={16} />
            </button>
          )}
          {status === 'done' && result && (
            <>
              <button type="button" className={`icon-btn accent${playing === 'out' ? ' on' : ''}`} title="Escuchar el resultado" aria-label="Escuchar el resultado" onClick={() => onPlay('out')}>
                <Icon name={playing === 'out' ? 'pause' : 'play'} size={16} />
              </button>
              <button type="button" className="icon-btn accent solid" title="Descargar" aria-label={`Descargar ${result.name}`} onClick={onDownload}>
                <Icon name="download" size={16} />
              </button>
            </>
          )}
          {info && !busy && !running && (status === 'ready' || status === 'failed' || status === 'cancelled' || status === 'done') && (
            <button type="button" className="icon-btn" title={status === 'done' ? 'Convertir otra vez este' : 'Convertir solo este'} aria-label="Convertir solo este" onClick={onConvertOne}>
              <Icon name={status === 'done' ? 'refresh' : 'convert'} size={16} />
            </button>
          )}
          <button type="button" className="icon-btn danger" title="Quitar de la lista" aria-label="Quitar de la lista" disabled={busy} onClick={onRemove}>
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>
      {item.expanded && info && <FileDetail item={item} info={info} view={view} onOverrides={onOverrides} />}
    </li>
  );
}

function FileDetail({ item, info, view, onOverrides }: { item: FileItem; info: MediaInfo; view: RowView | null; onOverrides: (o: FileOverrides) => void }) {
  const o = item.overrides;
  const track = o.track ?? 0;
  const a = info.audio[track];
  const duration = info.duration ?? a.duration ?? 0;
  const audio = useRef<HTMLAudioElement>(null);
  const [current, setCurrent] = useState(0);
  const stopAt = useRef<number | null>(null);
  const start = o.trimStart ?? 0;
  const end = o.trimEnd ?? duration;
  const srcTags = effectiveTags(info, track);
  const set = (patch: Partial<FileOverrides>) => onOverrides({ ...o, ...patch });
  const setTag = (k: TagKey, v: string) => set({ tags: { ...(o.tags ?? {}), [k]: v } });

  const select = (s: number, e: number) => {
    const ns = Math.max(0, Math.round(s * 100) / 100);
    const ne = Math.min(duration, Math.round(e * 100) / 100);
    set({ trimStart: ns > 0.004 ? ns : undefined, trimEnd: ne < duration - 0.004 ? ne : undefined });
  };

  const playSelection = () => {
    const el = audio.current;
    if (!el) return;
    el.currentTime = start;
    stopAt.current = end;
    void el.play();
  };

  const notes = [...(view?.warnings ?? []), ...(view?.notes ?? []), ...(item.status === 'done' ? (item.result?.notes ?? []) : [])];

  return (
    <div className="detail">
      {duration > 0 && (
        <Waveform
          file={item.file}
          duration={duration}
          start={start}
          end={end}
          current={current}
          onSelect={select}
          onSeek={(t) => {
            if (audio.current) audio.current.currentTime = t;
            setCurrent(t);
          }}
        />
      )}
      <audio
        ref={audio}
        src={item.srcUrl}
        controls
        preload="metadata"
        className="detail-audio"
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          setCurrent(t);
          if (stopAt.current != null && t >= stopAt.current) {
            e.currentTarget.pause();
            stopAt.current = null;
          }
        }}
        onPause={() => (stopAt.current = null)}
      />
      <div className="trim">
        <TimeInput label="Inicio" value={o.trimStart} placeholder="0:00" onChange={(v) => select(v ?? 0, end)} />
        <TimeInput label="Final" value={o.trimEnd} placeholder={formatTime(duration, 2)} onChange={(v) => select(start, v ?? duration)} />
        <div className="trim-buttons">
          <button type="button" className="btn small" onClick={() => select(Math.min(current, end - 0.05), end)}>
            Inicio aquí
          </button>
          <button type="button" className="btn small" onClick={() => select(start, Math.max(current, start + 0.05))}>
            Final aquí
          </button>
          <button type="button" className="btn small" onClick={playSelection}>
            <Icon name="play" size={12} /> Escuchar el trozo
          </button>
          {(o.trimStart != null || o.trimEnd != null) && (
            <button type="button" className="btn small ghost" onClick={() => set({ trimStart: undefined, trimEnd: undefined })}>
              Sin recorte
            </button>
          )}
        </div>
        <div className="trim-len">
          Trozo: <b>{formatTime(end - start, 1)}</b> de {formatTime(duration, 1)}
        </div>
      </div>

      {info.audio.length > 1 && (
        <label className="track-select">
          <span>Pista de audio</span>
          <select className="select" value={track} onChange={(e) => set({ track: Number(e.target.value) })}>
            {info.audio.map((s) => (
              <option key={s.index} value={s.index}>
                {`Pista ${s.index + 1}: ${codecName(s)}${s.language ? ` (${s.language})` : ''}${s.title ? ` · ${s.title}` : ''}`}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="detail-cols">
        <div>
          <div className="subhead">Etiquetas de este archivo</div>
          <div className="tag-grid">
            {(['title', 'artist', 'album', 'track'] as TagKey[]).map((k) => (
              <label key={k} className="tag-field">
                <span>{TAG_LABELS[k]}</span>
                <input className="input" value={o.tags?.[k] ?? ''} placeholder={readTag(srcTags, k) || '(vacío)'} onChange={(e) => setTag(k, e.target.value)} />
              </label>
            ))}
          </div>
        </div>
        <div>
          <div className="subhead">Información</div>
          <dl className="info">
            <dt>Formato</dt>
            <dd>{info.containerLong || info.container}</dd>
            <dt>Códec</dt>
            <dd>{a.codecLong}</dd>
            <dt>Tasa de bits</dt>
            <dd>{a.bitrate ?? info.bitrate ? `${a.bitrate ?? info.bitrate} kbps` : '—'}</dd>
            <dt>Frecuencia</dt>
            <dd>{formatRate(a.sampleRate)}</dd>
            <dt>Canales</dt>
            <dd>
              {formatChannels(a.channels)}
              {a.layout && a.layout !== 'stereo' && a.layout !== 'mono' ? ` (${a.layout})` : ''}
            </dd>
            {a.bitDepth != null && (
              <>
                <dt>Profundidad</dt>
                <dd>{a.bitDepth} bits</dd>
              </>
            )}
            <dt>Duración</dt>
            <dd>{formatTime(duration, 2)}</dd>
            <dt>Carátula</dt>
            <dd>{info.coverIndex != null ? 'Sí' : 'No'}</dd>
            {Object.keys(srcTags)
              .filter((k) => !['encoder', 'major_brand', 'minor_version', 'compatible_brands', 'handler_name', 'vendor_id', 'language', 'creation_time'].includes(k))
              .slice(0, 12)
              .map((k) => (
                <span key={k} className="info-pair">
                  <dt>{TAG_LABELS[k as TagKey] ?? k}</dt>
                  <dd>{srcTags[k]}</dd>
                </span>
              ))}
          </dl>
        </div>
      </div>
      {notes.length > 0 && (
        <ul className="notes">
          {[...new Set(notes)].map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
