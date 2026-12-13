import { useEffect, useRef, useState } from 'react';
import { Engine } from '../lib/engine';
import { CASES, runSelfTest, type SelfTestResult } from '../lib/selftest';
import { Icon } from './Icon';

/** Ayuda «Cómo se usa» y la autoprueba del motor. */
export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [results, setResults] = useState<SelfTestResult[]>([]);
  const [testing, setTesting] = useState(false);
  const stop = useRef(false);
  const engines = useRef<{ converter: Engine; prober: Engine } | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const start = async () => {
    setResults([]);
    setTesting(true);
    stop.current = false;
    // Motor propio para no mezclarse con las conversiones del usuario.
    engines.current = engines.current ?? { converter: new Engine('autoprueba'), prober: new Engine('autoprueba-lectura') };
    try {
      await runSelfTest(engines.current.converter, engines.current.prober, (r) => setResults((prev) => [...prev, r]), () => stop.current);
    } catch (e) {
      setResults((prev) => [...prev, { label: 'Preparación', ok: false, detail: e instanceof Error ? e.message : String(e), seconds: 0 }]);
    } finally {
      setTesting(false);
    }
  };

  const ok = results.filter((r) => r.ok).length;
  const failed = results.length - ok;

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onCancel={onClose} aria-labelledby="help-title">
      <div className="dialog-head">
        <h2 id="help-title">
          <Icon name="help" size={20} /> Cómo se usa
        </h2>
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      </div>
      <div className="dialog-body">
        <ol className="steps">
          <li>
            <b>Añade los archivos</b>: arrástralos a la ventana o pulsa «Elegir archivos» (también una carpeta entera). Vale cualquier
            audio y también vídeos: se saca su sonido.
          </li>
          <li>
            <b>Elige qué hacer</b>: en <i>Convertir</i> eliges el formato y todos los ajustes; en <i>Comprimir</i> solo dices cuánto
            quieres reducir (por calidad, a un tamaño en MB o a un porcentaje) y la app calcula el resto para cada archivo.
          </li>
          <li>
            <b>Para un archivo concreto</b>, el botón de las tijeras abre la onda: arrastra sobre ella para elegir el trozo, escúchalo y
            pon el título. Con el botón ▶ escuchas el original y, al terminar, el resultado.
          </li>
          <li>
            <b>Pulsa Convertir</b>. Al acabar, descarga cada archivo, todos en un ZIP o guárdalos de golpe en una carpeta.
          </li>
        </ol>
        <div className="help-clip">
          <h3>
            <Icon name="film" size={17} /> Videoclip para artistas
          </h3>
          <p>
            En la pestaña <b>Videoclip</b> eliges tu canción y un vídeo (o una foto, por ejemplo la portada), dices para dónde es (YouTube,
            TikTok, Instagram) y te llevas un <b>MP4</b>. Con «Como está», la imagen de tu vídeo no se toca y sale en un momento.
          </p>
        </div>
        <div className="help-grid">
          <div>
            <h3>¿Qué formato elijo?</h3>
            <ul>
              <li>
                <b>MP3</b>: el que funciona en todas partes.
              </li>
              <li>
                <b>M4A</b>: suena mejor que MP3 con el mismo peso; ideal para iPhone.
              </li>
              <li>
                <b>Opus</b>: el que menos ocupa (WhatsApp, Android, navegadores).
              </li>
              <li>
                <b>FLAC / ALAC</b>: sin perder nada, ocupan la mitad que un WAV.
              </li>
              <li>
                <b>WAV / AIFF</b>: sin comprimir, para editar o grabar en CD.
              </li>
              <li>
                <b>Sin recodificar</b>: recortar o cambiar etiquetas sin tocar el sonido.
              </li>
            </ul>
          </div>
          <div>
            <h3>Bueno saber</h3>
            <ul>
              <li>Todo se hace en este ordenador: los audios no se suben a internet.</li>
              <li>Pasar un MP3 a FLAC o WAV no mejora el sonido: solo ocupa más.</li>
              <li>Los originales nunca se modifican.</li>
              <li>Los ajustes y tus perfiles se recuerdan para la próxima vez.</li>
              <li>Archivos muy grandes (más de 1 GB) pueden no caber en la memoria del navegador.</li>
            </ul>
          </div>
        </div>

        <div className="selftest">
          <div className="selftest-head">
            <div>
              <h3>
                <Icon name="flask" size={17} /> Autoprueba
              </h3>
              <p className="muted small">Convierte un sonido de prueba a todos los formatos y con los efectos principales, y comprueba cada resultado ({CASES.length} pruebas, un par de minutos).</p>
            </div>
            {testing ? (
              <button type="button" className="btn" onClick={() => (stop.current = true)}>
                <Icon name="stop" size={14} /> Parar
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={start}>
                <Icon name="play" size={14} /> {results.length ? 'Repetir' : 'Empezar'}
              </button>
            )}
          </div>
          {results.length > 0 && (
            <>
              <div className="selftest-sum">
                {testing ? `Probando… ${results.length} de ${CASES.length}` : failed === 0 ? `Todo bien: ${ok} de ${results.length} pruebas superadas.` : `${failed} pruebas con problemas de ${results.length}.`}
              </div>
              <ul className="selftest-list">
                {results.map((r, i) => (
                  <li key={i} className={r.ok ? 'ok' : 'bad'}>
                    <Icon name={r.ok ? 'check' : 'alert'} size={14} />
                    <b>{r.label}</b>
                    <span>{r.detail}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
