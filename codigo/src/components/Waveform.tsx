import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { computePeaks, type Peaks } from '../lib/wave';
import { formatTime } from '../lib/util';

interface Props {
  file: File;
  duration: number;
  start: number;
  end: number;
  current: number;
  onSelect: (start: number, end: number) => void;
  onSeek: (t: number) => void;
}

type Drag = { kind: 'start' | 'end' | 'new'; anchor: number; moved: boolean; x0: number } | null;

/** Onda del audio con el trozo elegido resaltado. Se arrastra para elegir el trozo. */
export function Waveform({ file, duration, start, end, current, onSelect, onSeek }: Props) {
  const [peaks, setPeaks] = useState<Peaks | null | 'loading'>('loading');
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(null);
  const [width, setWidth] = useState(600);

  useEffect(() => {
    let alive = true;
    setPeaks('loading');
    computePeaks(file).then((p) => alive && setPeaks(p));
    return () => {
      alive = false;
    };
  }, [file]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !peaks || peaks === 'loading') return;
    const dpr = window.devicePixelRatio || 1;
    const h = 84;
    c.width = Math.round(width * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = `${width}px`;
    c.style.height = `${h}px`;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, h);
    const css = getComputedStyle(c);
    const on = css.getPropertyValue('--wave-on').trim() || '#5b4bff';
    const off = css.getPropertyValue('--wave-off').trim() || '#c9cbe0';
    const sel = css.getPropertyValue('--wave-sel').trim() || 'rgba(91,75,255,.08)';
    const x0 = (start / duration) * width;
    const x1 = (end / duration) * width;
    g.fillStyle = sel;
    g.fillRect(x0, 0, Math.max(1, x1 - x0), h);
    const p = peaks.peaks;
    const bar = 2;
    const gap = 1;
    const n = Math.floor(width / (bar + gap));
    let max = 0.01;
    for (let i = 0; i < p.length; i++) if (p[i] > max) max = p[i];
    for (let i = 0; i < n; i++) {
      const from = Math.floor((i / n) * p.length);
      const to = Math.max(from + 1, Math.floor(((i + 1) / n) * p.length));
      let v = 0;
      for (let j = from; j < to; j++) if (p[j] > v) v = p[j];
      const amp = Math.max(1, (v / max) * (h / 2 - 4));
      const x = i * (bar + gap);
      g.fillStyle = x >= x0 && x <= x1 ? on : off;
      g.fillRect(x, h / 2 - amp, bar, amp * 2);
    }
    // Asas del recorte.
    g.fillStyle = on;
    for (const x of [x0, x1]) {
      g.fillRect(Math.min(width - 2, Math.max(0, x - 1)), 0, 2, h);
      g.fillRect(Math.min(width - 8, Math.max(0, x - 4)), 0, 8, 10);
    }
    // Cursor de reproducción.
    if (current > 0) {
      const xc = (current / duration) * width;
      g.fillStyle = css.getPropertyValue('--text').trim() || '#111';
      g.fillRect(xc, 0, 1.5, h);
    }
  }, [peaks, width, start, end, current, duration]);

  const timeAt = (clientX: number) => {
    const r = canvas.current!.getBoundingClientRect();
    return Math.min(duration, Math.max(0, ((clientX - r.left) / r.width) * duration));
  };

  const onDown = (e: PointerEvent) => {
    const t = timeAt(e.clientX);
    const r = canvas.current!.getBoundingClientRect();
    const px = (sec: number) => (sec / duration) * r.width;
    const x = e.clientX - r.left;
    let kind: 'start' | 'end' | 'new' = 'new';
    if (Math.abs(x - px(start)) < 8) kind = 'start';
    else if (Math.abs(x - px(end)) < 8) kind = 'end';
    drag.current = { kind, anchor: t, moved: false, x0: e.clientX };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x0) > 3) d.moved = true;
    if (!d.moved) return;
    const t = timeAt(e.clientX);
    if (d.kind === 'start') onSelect(Math.min(t, end - 0.05), end);
    else if (d.kind === 'end') onSelect(start, Math.max(t, start + 0.05));
    else onSelect(Math.min(d.anchor, t), Math.max(d.anchor, t));
  };
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) onSeek(timeAt(e.clientX));
  };

  return (
    <div className="wave" ref={box}>
      {peaks === 'loading' && <div className="wave-msg">Dibujando la onda…</div>}
      {peaks === null && (
        <div className="wave-msg">El navegador no puede dibujar este formato, pero puedes recortar escribiendo los tiempos.</div>
      )}
      {peaks && peaks !== 'loading' && (
        <>
          <canvas
            ref={canvas}
            className="wave-canvas"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            role="slider"
            aria-label="Elegir el trozo arrastrando sobre la onda"
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={start}
          />
          <div className="wave-times">
            <span>0:00</span>
            <span>{formatTime(duration)}</span>
          </div>
        </>
      )}
    </div>
  );
}
