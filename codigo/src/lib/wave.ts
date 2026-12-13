/** Forma de onda para recortar y audio de prueba para la autoprueba. */

export interface Peaks {
  /** Máximo absoluto de cada tramo (0–1). */
  peaks: Float32Array;
  duration: number;
}

/** Límite para dibujar la onda: decodificar archivos enormes llenaría la memoria. */
export const MAX_WAVE_BYTES = 120 * 1024 * 1024;
export const MAX_WAVE_SECONDS = 40 * 60;

/** Decodifica con el navegador y saca los picos. Null si el navegador no sabe leerlo. */
export async function computePeaks(file: Blob, buckets = 1000): Promise<Peaks | null> {
  if (file.size > MAX_WAVE_BYTES) return null;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    if (audio.duration > MAX_WAVE_SECONDS) return null;
    const peaks = new Float32Array(buckets);
    const size = audio.length / buckets;
    for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) {
      const data = audio.getChannelData(c);
      for (let b = 0; b < buckets; b++) {
        const from = Math.floor(b * size);
        const to = Math.min(data.length, Math.floor((b + 1) * size));
        let max = peaks[b];
        // Basta con mirar una de cada pocas muestras para dibujar.
        const step = Math.max(1, Math.floor((to - from) / 400));
        for (let i = from; i < to; i += step) {
          const v = Math.abs(data[i]);
          if (v > max) max = v;
        }
        peaks[b] = max;
      }
    }
    return { peaks, duration: audio.duration };
  } catch {
    return null;
  } finally {
    void ctx.close();
  }
}

/**
 * WAV de prueba: `lead` s de silencio, un tono estéreo (440 Hz izquierda, 660 Hz derecha)
 * y `trail` s de silencio al final.
 */
export function makeTestWav(opts: { seconds?: number; lead?: number; trail?: number; rate?: number } = {}): Uint8Array {
  const { seconds = 2, lead = 0.5, trail = 0.5, rate = 44100 } = opts;
  const total = Math.round((lead + seconds + trail) * rate);
  const channels = 2;
  const bytes = total * channels * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, bytes, true);
  const start = Math.round(lead * rate);
  const end = Math.round((lead + seconds) * rate);
  for (let i = 0; i < total; i++) {
    let l = 0;
    let r = 0;
    if (i >= start && i < end) {
      const t = (i - start) / rate;
      const env = Math.min(1, t * 50, ((end - i) / rate) * 50);
      l = 0.5 * Math.sin(2 * Math.PI * 440 * t) * env;
      r = 0.3 * Math.sin(2 * Math.PI * 660 * t) * env;
    }
    v.setInt16(44 + i * 4, Math.round(l * 32767), true);
    v.setInt16(46 + i * 4, Math.round(r * 32767), true);
  }
  return new Uint8Array(buf);
}

/** Imagen PNG pequeña para probar la carátula. */
export async function makeTestCover(): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#4338ca';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#f59e0b';
  g.beginPath();
  g.arc(32, 32, 18, 0, Math.PI * 2);
  g.fill();
  const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}
