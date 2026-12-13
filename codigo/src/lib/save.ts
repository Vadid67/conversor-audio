/**
 * Guardar un resultado en el dispositivo.
 *
 * - Abierta como archivo o desde un servidor: enlace de descarga normal.
 * - Publicada como página de Claude (dentro de un marco aislado): el visor no deja descargar
 *   con enlaces ni con scripts; hay que pasar por la capacidad `downloads`
 *   (`claude.use('downloads')`), que enseña una confirmación al usuario y guarda el archivo.
 *   Esa capacidad solo admite ciertas extensiones: de audio, mp3, m4a y webm; el resto de
 *   formatos (wav, flac, opus, ogg…) se entregan dentro de un ZIP.
 */
import { makeZip } from './zip';

interface DownloadsNS {
  save(req: { filename: string; data: Blob }): Promise<{ status: string }>;
}
interface ClaudeGlobal {
  use(name: string): Promise<unknown>;
}

const claude = (): ClaudeGlobal | null => (window as unknown as { claude?: ClaudeGlobal }).claude ?? null;

/** Extensiones de lo que genera la app que la capacidad `downloads` admite sueltas. */
const DIRECT = new Set(['mp3', 'm4a', 'mp4', 'webm', 'zip']);

let capability: DownloadsNS | null = null;
let probing = false;

/** ¿Está la página dentro de otro marco (como las páginas de Claude)? */
export const isEmbedded = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/**
 * Pide la capacidad `downloads` en cuanto exista `window.claude` (puede aparecer algo después
 * de arrancar la página). Si no llega, se queda en null y se usa el enlace normal.
 */
export function prepareSaving(onReady?: () => void): void {
  if (probing || capability) return;
  probing = true;
  let tries = 0;
  const attempt = () => {
    const c = claude();
    if (!c) {
      if (++tries < 40) window.setTimeout(attempt, 250);
      return;
    }
    Promise.resolve(c.use('downloads'))
      .then((d) => {
        capability = (d as DownloadsNS | null) ?? null;
        if (capability) onReady?.();
      })
      .catch(() => undefined);
  };
  attempt();
}

export interface SaveResult {
  ok: boolean;
  /** Mensaje para el usuario cuando hay algo que contar (error o aviso). */
  message?: string;
  /** Se ha guardado dentro de un ZIP porque el visor no admite ese formato suelto. */
  zipped?: boolean;
}

function anchorDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const EXPLICACION: Record<string, string> = {
  host_unavailable: 'Esta aplicación del móvil no puede guardar archivos: abre el enlace en el navegador del teléfono o en un ordenador.',
  too_large: 'El archivo es demasiado grande para guardarlo desde aquí: prueba con uno más corto o con más compresión.',
  rate_limited: 'Hay otra confirmación abierta: acéptala o ciérrala y vuelve a pulsar.',
  unavailable: 'Este visor no permite guardar archivos.',
};

export async function saveBlob(blob: Blob, name: string): Promise<SaveResult> {
  if (!capability) {
    if (isEmbedded() && claude()) {
      return { ok: false, message: 'Todavía no está lista la descarga de este visor: espera un momento y vuelve a pulsar.' };
    }
    anchorDownload(blob, name);
    return { ok: true };
  }
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  let filename = name;
  let data = blob;
  let zipped = false;
  if (!DIRECT.has(ext)) {
    data = makeZip([{ name, data: new Uint8Array(await blob.arrayBuffer()) }]);
    filename = name.replace(/\.[^.]+$/, '') + '.zip';
    zipped = true;
  }
  try {
    await capability.save({ filename, data });
    return { ok: true, zipped };
  } catch (e) {
    const code = (e as { code?: string } | null)?.code ?? 'unavailable';
    if (code === 'declined') return { ok: false };
    return { ok: false, message: EXPLICACION[code] ?? `No se pudo guardar (${code}).` };
  }
}
