/**
 * Una conversión completa: lee el archivo, hace los análisis que hagan falta (silencios,
 * volumen) y la conversión final, con progreso y notas para el usuario.
 */
import type { Engine } from './engine';
import {
  finalArgs,
  levelArgs,
  outputName,
  planJob,
  silenceArgs,
  uniqueName,
  type LevelResult,
  type Plan,
} from './plan';
import {
  edgeSilence,
  explainError,
  parseLoudnorm,
  parseMaxVolume,
  parseProbeJson,
  parseProgressTime,
  parseSilences,
  type MediaInfo,
} from './probe';
import type { FileOverrides, Settings } from './settings';
import { extension, formatDuration, formatNumber, uid } from './util';

/** Lee la información de un archivo con ffprobe. */
export async function probeFile(engine: Engine, file: Blob, fileName: string): Promise<MediaInfo> {
  const id = uid('p');
  const ext = extension(fileName).replace(/[^a-z0-9]/g, '') || 'bin';
  const name = `probe_${id}.${ext}`;
  await engine.write(name, new Uint8Array(await file.arrayBuffer()));
  try {
    const { text, lines } = await engine.probe(
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', name],
      `probe_${id}.json`,
    );
    const info = parseProbeJson(text);
    if (!info) {
      if (text.includes('"streams"')) throw new Error('El archivo no tiene sonido.');
      throw new Error(lines.length ? explainError(lines) : 'No se reconoce como audio ni vídeo.');
    }
    return info;
  } finally {
    await engine.remove(name);
  }
}

export interface CoverImage {
  data: Uint8Array;
  type: string;
  name: string;
}

export interface ConvertRequest {
  file: Blob;
  fileName: string;
  info: MediaInfo;
  settings: Settings;
  overrides?: FileOverrides;
  index: number;
  coverImage?: CoverImage | null;
  usedNames?: Set<string>;
}

export interface ConvertResult {
  blob: Blob;
  name: string;
  plan: Plan;
  notes: string[];
  seconds: number;
}

export type ProgressFn = (fraction: number, stage: string) => void;

export async function convertFile(engine: Engine, req: ConvertRequest, onProgress: ProgressFn): Promise<ConvertResult> {
  const t0 = performance.now();
  const s = req.settings;
  const baseInput = {
    settings: s,
    info: req.info,
    fileName: req.fileName,
    fileSize: req.file.size,
    overrides: req.overrides,
    coverImage: !!req.coverImage,
  };
  let plan = planJob(baseInput);
  const notes = [...plan.notes, ...plan.warnings];

  const id = uid('c');
  const inExt = extension(req.fileName).replace(/[^a-z0-9]/g, '') || 'bin';
  const inName = `in_${id}.${inExt}`;
  const outName = `out_${id}.${plan.ext}`;
  const coverExt = req.coverImage ? (req.coverImage.type.includes('png') ? 'png' : req.coverImage.type.includes('jpeg') || req.coverImage.type.includes('jpg') ? 'jpg' : extension(req.coverImage.name) || 'img') : '';
  const coverName = req.coverImage ? `cover_${id}.${coverExt}` : undefined;

  const weights = {
    silence: plan.needsSilencePass ? 0.15 : 0,
    level: plan.levelPass !== 'none' ? 0.35 : 0,
    final: 1,
  };
  const totalWeight = weights.silence + weights.level + weights.final;
  let done = 0;
  const stageProgress = (weight: number, duration: number | null, stage: string) => (line: string) => {
    const t = parseProgressTime(line);
    if (t != null && duration && duration > 0) {
      const frac = Math.min(1, Math.max(0, t / duration));
      onProgress((done + frac * weight) / totalWeight, stage);
    }
  };

  onProgress(0, 'Preparando');
  if (plan.codec === 'libopus') await engine.fresh();
  await engine.write(inName, new Uint8Array(await req.file.arrayBuffer()));
  if (req.coverImage && coverName) await engine.write(coverName, req.coverImage.data.slice());
  try {
    // 1) Silencios de los extremos.
    if (plan.needsSilencePass) {
      const r = await engine.run(silenceArgs(plan, s, inName), stageProgress(weights.silence, plan.segDuration, 'Buscando silencios'));
      done += weights.silence;
      const edges = edgeSilence(parseSilences(r.lines), plan.segDuration);
      if (edges.allSilent) {
        notes.push('Todo el audio es silencio: no se recorta nada.');
        plan = planJob({ ...baseInput, silenceDone: true });
      } else {
        const lead = s.silenceStart ? Math.max(0, edges.lead - 0.05) : 0;
        const trail = s.silenceEnd && edges.trailStart != null ? edges.trailStart + 0.1 : null;
        const trimStart = plan.start + lead;
        let trimEnd = plan.end ?? undefined;
        if (trail != null && plan.segDuration != null && trail < plan.segDuration) trimEnd = plan.start + trail;
        const removed = lead + (trail != null && plan.segDuration != null ? Math.max(0, plan.segDuration - trail) : 0);
        plan = planJob({
          ...baseInput,
          overrides: { ...req.overrides, trimStart, trimEnd },
          silenceDone: true,
        });
        if (removed >= 0.05) notes.push(`Se quitan ${formatNumber(removed, 1)} s de silencio en los extremos.`);
      }
    }

    // 2) Volumen.
    const level: LevelResult = {};
    if (plan.levelPass !== 'none') {
      const stage = plan.levelPass === 'peak' ? 'Midiendo picos' : 'Midiendo sonoridad';
      const r = await engine.run(levelArgs(plan, s, inName), stageProgress(weights.level, plan.segDuration, stage));
      done += weights.level;
      if (plan.levelPass === 'peak') {
        level.maxVolume = parseMaxVolume(r.lines);
        if (level.maxVolume == null) notes.push('No se pudo medir el pico (¿audio en silencio?): no se normaliza.');
        else notes.push(`Pico original ${formatNumber(level.maxVolume, 1)} dB → ${formatNumber(s.peakTarget, 1)} dB.`);
      } else {
        level.loudness = parseLoudnorm(r.lines);
        if (!level.loudness) notes.push('No se pudo medir la sonoridad: se iguala en una sola pasada.');
        else notes.push(`Sonoridad original ${formatNumber(level.loudness.input_i, 1)} LUFS → ${s.loudnessTarget} LUFS.`);
      }
    }

    // 3) Conversión.
    const names = {
      input: inName,
      output: outName,
      cover: coverName,
      coverNeedsEncode: !!req.coverImage && !/png|jpe?g/.test(coverExt),
    };
    let r = await engine.run(
      finalArgs(plan, s, req.info, names, level, req.overrides?.tags),
      stageProgress(weights.final, plan.outDuration, 'Convirtiendo'),
    );
    if (r.code !== 0 && plan.cover !== 'none') {
      await engine.remove(outName);
      r = await engine.run(
        finalArgs(plan, s, req.info, names, level, req.overrides?.tags, false),
        stageProgress(weights.final, plan.outDuration, 'Convirtiendo'),
      );
      if (r.code === 0) notes.push(`${plan.format.label} no admitió la carátula: se guarda sin ella.`);
    }
    if (r.code !== 0) throw new Error(explainError(r.lines));

    const data = await engine.read(outName);
    if (!data.length) throw new Error('El resultado salió vacío.');
    onProgress(1, 'Terminado');
    const name = uniqueName(outputName(s.nameTemplate, req.fileName, plan, req.index), req.usedNames ?? new Set());
    const seconds = (performance.now() - t0) / 1000;
    if (plan.outDuration && Math.abs(plan.speed - 1) > 1e-6) {
      notes.push(`Nueva duración: ${formatDuration(plan.outDuration)}.`);
    }
    return {
      blob: new Blob([data as Uint8Array<ArrayBuffer>], { type: plan.mime }),
      name,
      plan,
      notes: [...new Set(notes)],
      seconds,
    };
  } finally {
    await engine.remove(inName, outName, ...(coverName ? [coverName] : []));
  }
}
