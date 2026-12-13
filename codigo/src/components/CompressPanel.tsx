import { LEVEL_NAMES, type CompressFormat, type CompressOptions } from '../lib/compress';
import { normalizeSettings, type Settings } from '../lib/settings';
import { formatBytes, formatChange } from '../lib/util';
import { Icon } from './Icon';
import { Field, Note, Range, Section, Segmented, Toggle } from './ui';

interface Props {
  opts: CompressOptions;
  onChange: (o: CompressOptions) => void;
  settings: Settings;
  onSettings: (s: Settings) => void;
  totals: { before: number; after: number; files: number };
}

const FORMATS: { value: CompressFormat; label: string; hint: string }[] = [
  { value: 'auto', label: 'Automático', hint: 'El mismo tipo que el original (MP3 sigue siendo MP3…). Los WAV y FLAC pasan a MP3.' },
  { value: 'mp3', label: 'MP3', hint: 'El que se oye en todas partes.' },
  { value: 'm4a', label: 'M4A', hint: 'Suena mejor que MP3 con el mismo peso. Ideal para iPhone.' },
  { value: 'opus', label: 'Opus', hint: 'El que menos ocupa con buena calidad (WhatsApp, Android, navegadores).' },
  { value: 'ogg', label: 'OGG', hint: 'Libre y con buena calidad.' },
  { value: 'flac', label: 'FLAC', hint: 'Sin perder nada: los WAV ocupan la mitad.' },
];

export function CompressPanel({ opts, onChange, settings, onSettings, totals }: Props) {
  const set = (patch: Partial<CompressOptions>) => onChange({ ...opts, ...patch });
  const level = LEVEL_NAMES[opts.level];
  const formatHint = FORMATS.find((f) => f.value === opts.format)?.hint;
  const saved = totals.before - totals.after;

  return (
    <div className="panel-stack">
      <div className="compress-hero">
        <Icon name="compress" size={22} />
        <div>
          <b>Reduce lo que ocupan tus audios</b>
          <p>Elige cuánto y la app calcula la mejor calidad para cada archivo. Los originales no se tocan.</p>
        </div>
      </div>

      <Section title="¿Qué hay en los audios?" icon="music">
        <Segmented
          value={opts.content}
          options={[
            { value: 'music', label: 'Música' },
            { value: 'voice', label: 'Voz (notas, reuniones, podcast)' },
          ]}
          onChange={(content) => set({ content })}
        />
        {opts.content === 'voice' && <p className="muted small">La voz se pasa a mono y se quitan frecuencias que no se oyen al hablar: ocupa muchísimo menos.</p>}
      </Section>

      <Section title="¿Cuánto quieres reducir?" icon="sliders">
        <Segmented
          small
          value={opts.target}
          options={[
            { value: 'level', label: 'Por calidad' },
            { value: 'size', label: 'A un tamaño' },
            { value: 'percent', label: 'A un porcentaje' },
          ]}
          onChange={(target) => set({ target })}
        />
        {opts.target === 'level' && (
          <Field label="Nivel de compresión">
            <Range
              min={1}
              max={5}
              value={opts.level}
              onChange={(v) => set({ level: v as CompressOptions['level'] })}
              display={
                <>
                  <b>{level.name}</b> <span className="q">{level.hint}</span>
                </>
              }
              marks={['Más calidad', 'Menos peso']}
              ariaLabel="Nivel de compresión"
            />
          </Field>
        )}
        {opts.target === 'size' && (
          <Field label="Tamaño máximo de cada archivo" hint="Se calcula la mejor calidad que cabe en ese tamaño según lo que dure cada audio.">
            <div className="size-input">
              <input
                className="input"
                type="number"
                min={0.1}
                step={0.5}
                value={opts.targetMB}
                onChange={(e) => set({ targetMB: Math.max(0.1, Number(e.target.value) || 0.1) })}
              />
              <span>MB</span>
              <div className="quick">
                {[1, 5, 10, 16, 25].map((mb) => (
                  <button key={mb} type="button" className={`chip${opts.targetMB === mb ? ' on' : ''}`} onClick={() => set({ targetMB: mb })} title={mb === 16 ? 'Límite de WhatsApp' : mb === 25 ? 'Límite de Gmail' : undefined}>
                    {mb} MB
                  </button>
                ))}
              </div>
            </div>
          </Field>
        )}
        {opts.target === 'percent' && (
          <Field label="Tamaño final respecto al original">
            <Range
              min={5}
              max={90}
              step={5}
              value={opts.percent}
              onChange={(percent) => set({ percent })}
              display={
                <>
                  <b>{opts.percent} %</b> <span className="q">ahorra un {100 - opts.percent} %</span>
                </>
              }
            />
          </Field>
        )}
      </Section>

      <Section title="Formato" icon="file" defaultOpen={opts.format !== 'auto'}>
        <div className="chips">
          {FORMATS.map((f) => (
            <button key={f.value} type="button" className={`chip${opts.format === f.value ? ' on' : ''}`} onClick={() => set({ format: f.value })}>
              {f.label}
            </button>
          ))}
        </div>
        {formatHint && <p className="muted small">{formatHint}</p>}
        {opts.content === 'music' && opts.format !== 'flac' && (
          <Toggle checked={opts.forceMono} onChange={(forceMono) => set({ forceMono })} label="Pasar a mono" hint="Ocupa menos, pero se pierde la sensación de estéreo." />
        )}
        <Toggle checked={settings.keepTags} onChange={(keepTags) => onSettings(normalizeSettings({ ...settings, keepTags }))} label="Conservar etiquetas y título" />
        <Toggle checked={settings.keepCover} onChange={(keepCover) => onSettings(normalizeSettings({ ...settings, keepCover }))} label="Conservar la carátula" />
      </Section>

      {totals.files > 0 && (
        <div className="savings">
          <div>
            <small>Ahora</small>
            <b>{formatBytes(totals.before)}</b>
          </div>
          <Icon name="convert" size={18} />
          <div>
            <small>Después (aprox.)</small>
            <b>{formatBytes(totals.after)}</b>
          </div>
          <div className={`savings-pct${saved > 0 ? ' good' : ' bad'}`}>{formatChange(totals.before, totals.after)}</div>
        </div>
      )}
      {totals.files > 0 && saved <= 0 && <Note kind="warn">Con estos ajustes los archivos no bajarían de tamaño. Prueba un nivel más alto o otro formato.</Note>}
    </div>
  );
}
