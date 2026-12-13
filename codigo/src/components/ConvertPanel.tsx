import { useRef, useState } from 'react';
import { FORMATS, getFormat, OPUS_FRAMES, PCM, RATES_ALL, rateLabel, type FormatDef, type FormatId } from '../lib/formats';
import { activeEffects } from '../lib/plan';
import {
  applyPreset,
  BUILT_IN_PRESETS,
  DEFAULT_SETTINGS,
  normalizeSettings,
  presetFromSettings,
  switchFormat,
  TAG_LABELS,
  type ChannelMode,
  type Preset,
  type Settings,
  type TagKey,
} from '../lib/settings';
import { formatNumber, uid } from '../lib/util';
import { Icon } from './Icon';
import { Field, Note, Range, Section, Segmented, Select, Toggle, type Option } from './ui';

export interface CoverPick {
  url: string;
  name: string;
  type: string;
  data: Uint8Array;
}

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
  presets: Preset[];
  onPresetsChange: (p: Preset[]) => void;
  cover: CoverPick | null;
  onCover: (file: File | null) => void;
  sampleName: string | null;
}

/** Límites de kbps a partir de los cuales la calidad es Baja, Normal, Alta y Máxima. */
const QUALITY_STEPS: Partial<Record<FormatId, number[]>> = {
  mp3: [64, 112, 160, 224],
  m4a: [48, 96, 128, 192],
  aac: [48, 96, 128, 192],
  m4r: [48, 96, 128, 192],
  opus: [24, 48, 96, 160],
  webm: [24, 48, 96, 160],
  ogg: [64, 96, 128, 192],
  wma: [48, 64, 128, 160],
  ac3: [96, 160, 224, 384],
  mp2: [64, 128, 192, 256],
};

export function qualityWord(format: FormatId, kbps: number): string {
  const steps = QUALITY_STEPS[format];
  if (!steps) return '';
  const words = ['Voz', 'Baja', 'Normal', 'Alta', 'Máxima'];
  let i = 0;
  while (i < steps.length && kbps > steps[i]) i++;
  return words[i];
}

const CHANNEL_OPTIONS: Option<ChannelMode>[] = [
  { value: 'original', label: 'Como el original' },
  { value: 'stereo', label: 'Estéreo' },
  { value: 'mono', label: 'Mono (mezcla los dos)' },
  { value: 'left', label: 'Solo el canal izquierdo' },
  { value: 'right', label: 'Solo el canal derecho' },
  { value: 'swap', label: 'Intercambiar izquierdo y derecho' },
];

const SPEEDS = [0.25, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.75, 2, 2.5, 3, 4];

const LOUDNESS: Option<number>[] = [
  { value: -14, label: '−14 LUFS · Spotify, YouTube' },
  { value: -16, label: '−16 LUFS · Podcast, Apple Music' },
  { value: -18, label: '−18 LUFS · Audiolibros, voz' },
  { value: -23, label: '−23 LUFS · Televisión (EBU R128)' },
  { value: -24, label: '−24 LUFS · Televisión EE. UU.' },
];

function FormatCard({ f, selected, onSelect }: { f: FormatDef; selected: boolean; onSelect: () => void }) {
  return (
    <button type="button" className={`format-card${selected ? ' on' : ''}${f.kind === 'copy' ? ' copy' : ''}`} onClick={onSelect} aria-pressed={selected}>
      <span className="format-name">{f.label}</span>
      <span className="format-tag">{f.tagline}</span>
      <span className={`format-kind k-${f.kind}`}>
        {f.kind === 'lossy' ? 'Comprimido' : f.kind === 'lossless' ? 'Sin pérdida' : f.kind === 'pcm' ? 'Sin comprimir' : 'Original'}
      </span>
    </button>
  );
}

export function ConvertPanel({ settings: s, onChange, presets, onPresetsChange, cover, onCover, sampleName }: Props) {
  const f = getFormat(s.format);
  const set = (patch: Partial<Settings>) => onChange(normalizeSettings({ ...s, ...patch }));
  const setTag = (k: TagKey, v: string) => set({ tags: { ...s.tags, [k]: v } });
  const [saving, setSaving] = useState(false);
  const [presetName, setPresetName] = useState('');
  const coverInput = useRef<HTMLInputElement>(null);
  const effects = activeEffects(s);
  const tagCount = Object.values(s.tags).filter((v) => v?.trim()).length;
  const copy = f.kind === 'copy';

  const rates = f.kind === 'pcm' || f.kind === 'lossless' || f.id === 'ogg' ? RATES_ALL : f.sampleRates;
  const rateOptions: Option<number>[] = [{ value: 0, label: 'Como el original' }, ...rates.map((r) => ({ value: r, label: rateLabel(r) }))];

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    const description = [f.label, s.mode === 'vbr' && f.vbr ? f.vbr.name(s.vbrQuality) : f.bitrates.length ? `${s.bitrate} kbps` : ''].filter(Boolean).join(' · ');
    onPresetsChange([...presets, { id: uid('perfil'), name, description, settings: presetFromSettings(s) }]);
    setSaving(false);
    setPresetName('');
  };

  return (
    <div className="panel-stack">
      <Section title="Perfiles rápidos" icon="wand" defaultOpen>
        <div className="presets">
          {BUILT_IN_PRESETS.map((p) => (
            <button key={p.id} type="button" className="preset" title={p.description} onClick={() => onChange(applyPreset(s, p))}>
              {p.name}
            </button>
          ))}
        </div>
        {presets.length > 0 && (
          <div className="presets mine">
            {presets.map((p) => (
              <span key={p.id} className="preset own">
                <button type="button" title={p.description} onClick={() => onChange(applyPreset(s, p))}>
                  {p.name}
                </button>
                <button
                  type="button"
                  className="preset-del"
                  aria-label={`Borrar el perfil ${p.name}`}
                  title="Borrar este perfil"
                  onClick={() => onPresetsChange(presets.filter((x) => x.id !== p.id))}
                >
                  <Icon name="x" size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {saving ? (
          <form
            className="preset-save"
            onSubmit={(e) => {
              e.preventDefault();
              savePreset();
            }}
          >
            <input autoFocus className="input" placeholder="Nombre del perfil" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
            <button type="submit" className="btn small primary" disabled={!presetName.trim()}>
              Guardar
            </button>
            <button type="button" className="btn small ghost" onClick={() => setSaving(false)}>
              Cancelar
            </button>
          </form>
        ) : (
          <button type="button" className="link-btn" onClick={() => setSaving(true)}>
            <Icon name="save" size={14} /> Guardar los ajustes actuales como perfil
          </button>
        )}
      </Section>

      <Section title="Formato de salida" icon="file" badge={f.label}>
        <div className="format-grid">
          {FORMATS.map((x) => (
            <FormatCard key={x.id} f={x} selected={x.id === s.format} onSelect={() => onChange(switchFormat(s, x.id))} />
          ))}
        </div>
        <p className="compat">
          <Icon name="info" size={14} /> {f.compat}
        </p>
      </Section>

      {copy ? (
        <Note>
          Se copia el sonido tal cual, sin perder nada y muy rápido. Sirve para <b>recortar</b> (botón de las tijeras en cada archivo),
          sacar el audio de un vídeo o cambiar las etiquetas. No se aplican efectos ni cambios de calidad.
        </Note>
      ) : (
        <Section title="Calidad" icon="sliders">
          {f.modes.length > 1 && (
            <Field label="Tipo de tasa">
              <Segmented value={s.mode} options={f.modes.map((m) => ({ value: m, label: f.modeLabels[m] ?? m }))} onChange={(mode) => set({ mode })} small />
            </Field>
          )}
          {f.kind === 'lossy' && s.mode === 'vbr' && f.vbr && (
            <Field
              label="Calidad variable"
              hint={
                f.vbr.lowerIsBetter
                  ? 'El archivo usa más bits donde la música lo necesita. V0 es la mejor calidad.'
                  : 'El archivo usa más bits donde la música lo necesita. 10 es la mejor calidad.'
              }
            >
              <Range
                min={0}
                max={f.vbr.max - f.vbr.min}
                value={f.vbr.lowerIsBetter ? f.vbr.max - s.vbrQuality : s.vbrQuality - f.vbr.min}
                onChange={(v) => set({ vbrQuality: f.vbr!.lowerIsBetter ? f.vbr!.max - v : v + f.vbr!.min })}
                display={
                  <>
                    <b>{f.vbr.name(s.vbrQuality)}</b> ≈ {f.vbr.kbps[s.vbrQuality - f.vbr.min]} kbps
                  </>
                }
                marks={['Menos peso', 'Más calidad']}
                ariaLabel="Calidad variable"
              />
            </Field>
          )}
          {f.kind === 'lossy' && (s.mode !== 'vbr' || !f.vbr) && (
            <Field
              label={s.mode === 'abr' && f.id === 'mp3' ? 'Tasa media' : 'Tasa de bits'}
              hint="Más kbps = mejor sonido y más peso. Cada minuto ocupa kbps × 7,5 KB."
            >
              <Range
                min={0}
                max={f.bitrates.length - 1}
                value={Math.max(0, f.bitrates.indexOf(s.bitrate))}
                onChange={(i) => set({ bitrate: f.bitrates[i] })}
                display={
                  <>
                    <b>{s.bitrate}</b> kbps <span className="q">{qualityWord(f.id, s.bitrate)}</span>
                  </>
                }
                marks={[`${f.bitrates[0]} kbps`, `${f.bitrates[f.bitrates.length - 1]} kbps`]}
                ariaLabel="Tasa de bits"
              />
            </Field>
          )}
          {f.kind === 'pcm' && f.pcm && (
            <Field label="Codificación" hint="16 bits es la calidad de un CD. 24 bits o coma flotante, para editar.">
              <Select value={s.pcm} options={PCM.filter((p) => f.pcm!.includes(p.id)).map((p) => ({ value: p.id, label: p.label }))} onChange={(pcm) => set({ pcm })} />
            </Field>
          )}
          {f.bitDepths && (
            <Field label="Profundidad de bits">
              <Segmented
                small
                value={s.bitDepth}
                options={[
                  { value: 0, label: 'Como el original' },
                  { value: 16, label: '16 bits' },
                  { value: 24, label: '24 bits' },
                ]}
                onChange={(bitDepth) => set({ bitDepth })}
              />
            </Field>
          )}
          {f.kind === 'lossless' && (
            <Note kind="ok">Sin pérdida: el sonido es idéntico al original; solo cambia cuánto ocupa.</Note>
          )}
        </Section>
      )}

      {!copy && (
        <Section title="Frecuencia y canales" icon="waves">
          <Field label="Frecuencia de muestreo" hint="44,1 kHz es la de los CD; 48 kHz, la del vídeo. Bajarla quita agudos y reduce el peso.">
            <Select value={s.sampleRate} options={rateOptions} onChange={(sampleRate) => set({ sampleRate })} ariaLabel="Frecuencia de muestreo" />
          </Field>
          <Field label="Canales">
            <Select value={s.channels} options={CHANNEL_OPTIONS} onChange={(channels) => set({ channels })} ariaLabel="Canales" />
          </Field>
        </Section>
      )}

      {!copy && (f.encoderLevel || f.id === 'mp3' || f.codec === 'libopus') && (
        <Section title="Opciones avanzadas del códec" icon="sliders" defaultOpen={false}>
          {f.encoderLevel && (
            <Field label={f.encoderLevel.label} hint={f.encoderLevel.hint}>
              <Range
                min={f.encoderLevel.min}
                max={f.encoderLevel.max}
                value={s.encoderLevel >= 0 ? s.encoderLevel : f.encoderLevel.default}
                onChange={(encoderLevel) => set({ encoderLevel })}
                display={
                  <>
                    <b>{s.encoderLevel >= 0 ? s.encoderLevel : f.encoderLevel.default}</b>
                    {s.encoderLevel < 0 && <span className="q">por defecto</span>}
                  </>
                }
                ariaLabel={f.encoderLevel.label}
              />
            </Field>
          )}
          {f.id === 'mp3' && (
            <Toggle
              checked={s.jointStereo}
              onChange={(jointStereo) => set({ jointStereo })}
              label="Estéreo conjunto (joint stereo)"
              hint="Aprovecha lo que comparten los dos canales: mejor calidad al mismo peso."
            />
          )}
          {f.codec === 'libopus' && (
            <>
              <Field label="Optimizar para">
                <Segmented
                  small
                  value={s.opusApplication}
                  options={[
                    { value: 'audio', label: 'Música' },
                    { value: 'voip', label: 'Voz' },
                    { value: 'lowdelay', label: 'Retardo mínimo' },
                  ]}
                  onChange={(opusApplication) => set({ opusApplication })}
                />
              </Field>
              <Field label="Duración de trama" hint="20 ms es lo normal; tramas cortas, para retardo mínimo.">
                <Select
                  value={s.opusFrame}
                  options={OPUS_FRAMES.map((v) => ({ value: v, label: `${formatNumber(v)} ms` }))}
                  onChange={(opusFrame) => set({ opusFrame })}
                />
              </Field>
            </>
          )}
        </Section>
      )}

      {!copy && (
        <Section title="Efectos y arreglos" icon="wand" badge={effects.length || undefined} defaultOpen={effects.length > 0}>
          <Field label="Volumen">
            <Range
              min={-20}
              max={20}
              step={0.5}
              value={s.volumeDb}
              onChange={(volumeDb) => set({ volumeDb })}
              display={<b>{s.volumeDb > 0 ? '+' : s.volumeDb < 0 ? '−' : ''}{formatNumber(Math.abs(s.volumeDb))} dB</b>}
              ariaLabel="Volumen"
            />
          </Field>
          <Field
            label="Normalizar"
            hint={
              s.normalize === 'peak'
                ? 'Sube o baja todo por igual hasta que el pico más alto llegue al nivel elegido.'
                : s.normalize === 'loudness'
                  ? 'Iguala lo fuerte que se oye (como hacen Spotify o la tele), en dos pasadas para no deformar el sonido.'
                  : 'Deja todos los audios al mismo volumen.'
            }
          >
            <Segmented
              small
              value={s.normalize}
              options={[
                { value: 'off', label: 'No' },
                { value: 'peak', label: 'Por pico' },
                { value: 'loudness', label: 'Por sonoridad' },
              ]}
              onChange={(normalize) => set({ normalize })}
            />
          </Field>
          {s.normalize === 'peak' && (
            <Field label="Pico máximo">
              <Range
                min={-12}
                max={0}
                step={0.5}
                value={s.peakTarget}
                onChange={(peakTarget) => set({ peakTarget })}
                display={<b>{s.peakTarget === 0 ? '0' : `−${formatNumber(Math.abs(s.peakTarget))}`} dB</b>}
              />
            </Field>
          )}
          {s.normalize === 'loudness' && (
            <div className="two">
              <Field label="Sonoridad">
                <Select value={s.loudnessTarget} options={LOUDNESS} onChange={(loudnessTarget) => set({ loudnessTarget })} />
              </Field>
              <Field label="Pico real máx.">
                <Select
                  value={s.truePeak}
                  options={[-0.5, -1, -1.5, -2, -3].map((v) => ({ value: v, label: `−${formatNumber(Math.abs(v))} dBTP` }))}
                  onChange={(truePeak) => set({ truePeak })}
                />
              </Field>
            </div>
          )}

          <div className="two">
            <Field label="Fundido de entrada">
              <Range min={0} max={10} step={0.5} value={s.fadeIn} onChange={(fadeIn) => set({ fadeIn })} display={<b>{formatNumber(s.fadeIn)} s</b>} />
            </Field>
            <Field label="Fundido de salida">
              <Range min={0} max={10} step={0.5} value={s.fadeOut} onChange={(fadeOut) => set({ fadeOut })} display={<b>{formatNumber(s.fadeOut)} s</b>} />
            </Field>
          </div>

          <Field label="Velocidad" hint="Cambia la duración sin que la voz suene más aguda ni más grave.">
            <Range
              min={0}
              max={SPEEDS.length - 1}
              value={SPEEDS.indexOf(s.speed) >= 0 ? SPEEDS.indexOf(s.speed) : SPEEDS.indexOf(1)}
              onChange={(i) => set({ speed: SPEEDS[i] })}
              display={<b>×{formatNumber(s.speed, 2)}</b>}
              marks={['Más lento', 'Más rápido']}
            />
          </Field>
          <Field label="Tono" hint="Sube o baja la nota sin cambiar la duración (12 semitonos = una octava).">
            <Range
              min={-12}
              max={12}
              value={s.pitch}
              onChange={(pitch) => set({ pitch })}
              display={<b>{s.pitch > 0 ? '+' : s.pitch < 0 ? '−' : ''}{Math.abs(s.pitch)} st</b>}
              marks={['Más grave', 'Más agudo']}
            />
          </Field>

          <div className="subhead">Silencios</div>
          <Toggle checked={s.silenceStart} onChange={(silenceStart) => set({ silenceStart })} label="Quitar el silencio del principio" />
          <Toggle checked={s.silenceEnd} onChange={(silenceEnd) => set({ silenceEnd })} label="Quitar el silencio del final" />
          <Toggle
            checked={s.silenceMiddle}
            onChange={(silenceMiddle) => set({ silenceMiddle })}
            label="Acortar los silencios largos de en medio"
            hint="Útil en grabaciones de voz y reuniones."
          />
          {(s.silenceStart || s.silenceEnd || s.silenceMiddle) && (
            <div className="two">
              <Field label="Se considera silencio">
                <Select
                  value={s.silenceThreshold}
                  options={[
                    { value: -60, label: 'Menos de −60 dB (muy estricto)' },
                    { value: -50, label: 'Menos de −50 dB (normal)' },
                    { value: -40, label: 'Menos de −40 dB (grabación con ruido)' },
                    { value: -30, label: 'Menos de −30 dB (mucho ruido)' },
                  ]}
                  onChange={(silenceThreshold) => set({ silenceThreshold })}
                />
              </Field>
              {s.silenceMiddle && (
                <Field label="Acortar si dura más de">
                  <Select
                    value={s.silenceMinDuration}
                    options={[0.5, 1, 2, 3, 5].map((v) => ({ value: v, label: `${formatNumber(v)} s` }))}
                    onChange={(silenceMinDuration) => set({ silenceMinDuration })}
                  />
                </Field>
              )}
            </div>
          )}

          <div className="subhead">Limpieza del sonido</div>
          <div className="two">
            <Field label="Quitar graves">
              <Select
                value={s.highpass}
                options={[
                  { value: 0, label: 'No' },
                  { value: 40, label: 'Por debajo de 40 Hz (retumbe)' },
                  { value: 80, label: 'Por debajo de 80 Hz (voz)' },
                  { value: 120, label: 'Por debajo de 120 Hz' },
                  { value: 200, label: 'Por debajo de 200 Hz' },
                  { value: 300, label: 'Por debajo de 300 Hz (teléfono)' },
                ]}
                onChange={(highpass) => set({ highpass })}
              />
            </Field>
            <Field label="Quitar agudos">
              <Select
                value={s.lowpass}
                options={[
                  { value: 0, label: 'No' },
                  { value: 16000, label: 'Por encima de 16 kHz' },
                  { value: 12000, label: 'Por encima de 12 kHz' },
                  { value: 8000, label: 'Por encima de 8 kHz' },
                  { value: 3400, label: 'Por encima de 3,4 kHz (teléfono)' },
                ]}
                onChange={(lowpass) => set({ lowpass })}
              />
            </Field>
            <Field label="Reducir ruido de fondo">
              <Select
                value={s.denoise}
                options={[
                  { value: 0, label: 'No' },
                  { value: 1, label: 'Suave' },
                  { value: 2, label: 'Medio' },
                  { value: 3, label: 'Fuerte' },
                ]}
                onChange={(denoise) => set({ denoise })}
              />
            </Field>
            <Field label="Compresor (igualar fuertes y flojos)">
              <Select
                value={s.dynamics}
                options={[
                  { value: 0, label: 'No' },
                  { value: 1, label: 'Suave' },
                  { value: 2, label: 'Fuerte' },
                ]}
                onChange={(dynamics) => set({ dynamics })}
              />
            </Field>
          </div>
          {effects.length > 0 && (
            <button
              type="button"
              className="link-btn"
              onClick={() =>
                set({
                  volumeDb: 0,
                  normalize: 'off',
                  fadeIn: 0,
                  fadeOut: 0,
                  speed: 1,
                  pitch: 0,
                  silenceStart: false,
                  silenceEnd: false,
                  silenceMiddle: false,
                  highpass: 0,
                  lowpass: 0,
                  denoise: 0,
                  dynamics: 0,
                  channels: ['left', 'right', 'swap'].includes(s.channels) ? 'original' : s.channels,
                })
              }
            >
              <Icon name="refresh" size={14} /> Quitar todos los efectos
            </button>
          )}
        </Section>
      )}

      <Section title="Etiquetas y carátula" icon="tag" badge={tagCount || undefined} defaultOpen={false}>
        {!f.tags && !copy && <Note kind="warn">{f.label} no guarda etiquetas (título, artista…).</Note>}
        <Toggle checked={s.keepTags} onChange={(keepTags) => set({ keepTags })} label="Conservar las etiquetas del original" hint="Título, artista, álbum, año…" />
        <Toggle
          checked={s.keepCover}
          onChange={(keepCover) => set({ keepCover })}
          label="Conservar o poner carátula"
          hint={f.cover || copy ? 'MP3, M4A, FLAC, ALAC y AIFF guardan la imagen del disco.' : `${f.label} no guarda carátula.`}
        />
        {s.keepCover && (f.cover || copy) && (
          <div className="cover-pick">
            {cover ? (
              <>
                <img src={cover.url} alt="" />
                <div>
                  <div className="cover-name">{cover.name}</div>
                  <small>Se pondrá en todos los archivos.</small>
                </div>
                <button type="button" className="btn small ghost" onClick={() => onCover(null)}>
                  Quitar
                </button>
              </>
            ) : (
              <button type="button" className="btn small" onClick={() => coverInput.current?.click()}>
                <Icon name="image" size={15} /> Poner otra carátula…
              </button>
            )}
            <input
              ref={coverInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/bmp,image/gif"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onCover(file);
                e.target.value = '';
              }}
            />
          </div>
        )}
        <div className="subhead">Escribir en todos los archivos</div>
        <p className="muted small">Lo que dejes vacío no se cambia. El título de cada canción se pone en cada archivo (botón de las tijeras).</p>
        <div className="tag-grid">
          {(['artist', 'album', 'album_artist', 'date', 'genre', 'composer', 'comment'] as TagKey[]).map((k) => (
            <label key={k} className={`tag-field${k === 'comment' ? ' wide' : ''}`}>
              <span>{TAG_LABELS[k]}</span>
              <input className="input" value={s.tags[k] ?? ''} onChange={(e) => setTag(k, e.target.value)} placeholder="(sin cambiar)" />
            </label>
          ))}
        </div>
      </Section>

      <Section title="Nombre de los archivos" icon="file" defaultOpen={false}>
        <input className="input mono" value={s.nameTemplate} onChange={(e) => set({ nameTemplate: e.target.value })} aria-label="Plantilla del nombre" />
        <div className="tokens">
          {[
            ['{nombre}', 'nombre original'],
            ['{formato}', 'MP3, FLAC…'],
            ['{calidad}', '192k, V2…'],
            ['{n}', 'número 01, 02…'],
          ].map(([t, d]) => (
            <button key={t} type="button" className="token" title={d} onClick={() => set({ nameTemplate: `${s.nameTemplate}${s.nameTemplate.endsWith(' ') ? '' : ' '}${t}`.trim() })}>
              {t} <small>{d}</small>
            </button>
          ))}
        </div>
        <p className="muted small">
          Ejemplo:{' '}
          <b>
            {(s.nameTemplate || '{nombre}')
              .replace(/\{nombre\}/gi, (sampleName ?? 'mi canción.wav').replace(/\.[^.]+$/, ''))
              .replace(/\{formato\}/gi, (f.ext || 'mp3').toUpperCase())
              .replace(/\{calidad\}/gi, s.mode === 'vbr' && f.vbr ? f.vbr.name(s.vbrQuality) : f.bitrates.length ? `${s.bitrate}k` : '')
              .replace(/\{n\}/gi, '01')}
            .{f.ext || 'mp3'}
          </b>
        </p>
        {s.nameTemplate !== DEFAULT_SETTINGS.nameTemplate && (
          <button type="button" className="link-btn" onClick={() => set({ nameTemplate: DEFAULT_SETTINGS.nameTemplate })}>
            <Icon name="refresh" size={14} /> Volver al nombre original
          </button>
        )}
      </Section>
    </div>
  );
}
