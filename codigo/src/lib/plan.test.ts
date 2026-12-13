import { describe, expect, it } from 'vitest';
import { compressSettings, DEFAULT_COMPRESS } from './compress';
import { FORMATS } from './formats';
import { buildFilters, finalArgs, levelArgs, outputName, planJob, silenceArgs, tempoChain, uniqueName, type PlanInput } from './plan';
import type { MediaInfo } from './probe';
import { applyPreset, BUILT_IN_PRESETS, normalizeSettings, switchFormat, type Settings } from './settings';

function info(over: Partial<MediaInfo['audio'][0]> = {}, extra: Partial<MediaInfo> = {}): MediaInfo {
  return {
    container: 'wav',
    containerLong: 'WAV / WAVE',
    duration: 180,
    bitrate: 1411,
    coverIndex: null,
    hasVideo: false,
    tags: {},
    audio: [
      {
        index: 0,
        codec: 'pcm_s16le',
        codecLong: 'PCM signed 16-bit',
        sampleRate: 44100,
        channels: 2,
        layout: 'stereo',
        sampleFmt: 's16',
        bitDepth: 16,
        bitrate: 1411,
        duration: 180,
        tags: {},
        ...over,
      },
    ],
    ...extra,
  };
}

function plan(s: Partial<Settings>, i: MediaInfo = info(), extra: Partial<PlanInput> = {}) {
  return planJob({ settings: normalizeSettings(s), info: i, fileName: 'tema.wav', fileSize: 31_752_044, ...extra });
}

function args(s: Partial<Settings>, i: MediaInfo = info(), extra: Partial<PlanInput> = {}) {
  const settings = normalizeSettings(s);
  const p = planJob({ settings, info: i, fileName: 'tema.wav', fileSize: 31_752_044, ...extra });
  return finalArgs(p, settings, i, { input: 'in.wav', output: `out.${p.ext}`, cover: extra.coverImage ? 'cover.png' : undefined }).join(' ');
}

describe('plan por formato', () => {
  it('MP3 constante, variable y media', () => {
    expect(args({ format: 'mp3', mode: 'cbr', bitrate: 192 })).toContain('-c:a libmp3lame -b:a 192k -compression_level 2 -joint_stereo 1');
    expect(args({ format: 'mp3', mode: 'vbr', vbrQuality: 0 })).toContain('-q:a 0');
    expect(args({ format: 'mp3', mode: 'abr', bitrate: 128 })).toContain('-b:a 128k -abr 1');
    expect(args({ format: 'mp3' })).toContain('-id3v2_version 3');
    expect(args({ format: 'mp3' })).toMatch(/-ar 44100 -ac 2/);
  });

  it('MP3 respeta los límites de MPEG', () => {
    const low = plan({ format: 'mp3', bitrate: 16 });
    expect(low.outRate).toBe(11025);
    expect(low.notes.join()).toMatch(/baja la frecuencia/);
    const capped = plan({ format: 'mp3', bitrate: 320, sampleRate: 22050 });
    expect(capped.bitrate).toBe(160);
    const forced = plan({ format: 'mp3', bitrate: 24, sampleRate: 44100 });
    expect(forced.bitrate).toBe(32);
    const hiRes = plan({ format: 'mp3' }, info({ sampleRate: 96000 }));
    expect(hiRes.outRate).toBe(48000);
  });

  it('AAC, Opus y Vorbis', () => {
    expect(args({ format: 'm4a', bitrate: 256 })).toContain('-c:a aac -b:a 256k -profile:a aac_low');
    expect(args({ format: 'm4a' })).toContain('-movflags +faststart');
    expect(plan({ format: 'm4a', bitrate: 512, channels: 'mono' }).bitrate).toBe(256);
    const opus = args({ format: 'opus', mode: 'cbr', bitrate: 64, opusApplication: 'voip', opusFrame: 10 });
    expect(opus).toContain('-c:a libopus -b:a 64k -vbr off -application voip -frame_duration 10 -compression_level 4');
    expect(opus).toContain('-ar 48000');
    expect(plan({ format: 'opus', bitrate: 510, channels: 'mono' }).bitrate).toBe(256);
    // Estéreo por debajo de 24 kbps rompe la libopus del navegador; en mono se permite.
    expect(plan({ format: 'opus', bitrate: 16, channels: 'stereo' }).bitrate).toBe(24);
    expect(plan({ format: 'opus', bitrate: 16, channels: 'mono' }).bitrate).toBe(16);
    expect(args({ format: 'ogg', mode: 'vbr', vbrQuality: -1 })).toContain('-c:a libvorbis -q:a -1');
    expect(args({ format: 'webm' })).toContain('-f webm');
  });

  it('sin pérdida y PCM', () => {
    expect(args({ format: 'flac', bitDepth: 24, encoderLevel: 8 })).toContain('-c:a flac -compression_level 8 -sample_fmt s32');
    expect(args({ format: 'flac' })).toContain('-sample_fmt s16');
    expect(plan({ format: 'flac' }, info({ codec: 'pcm_s24le', bitDepth: 24 })).bitDepth).toBe(24);
    expect(args({ format: 'alac', bitDepth: 24 })).toContain('-c:a alac -sample_fmt s32p');
    expect(args({ format: 'wav', pcm: 's24' })).toContain('-c:a pcm_s24le');
    expect(args({ format: 'wav', pcm: 'alaw', sampleRate: 8000, channels: 'mono' })).toContain('-c:a pcm_alaw -ar 8000 -ac 1');
    expect(args({ format: 'aiff', pcm: 'f32' })).toContain('-c:a pcm_f32be');
    expect(args({ format: 'aiff' })).toContain('-write_id3v2 1');
    // ADPCM solo admite dos canales.
    expect(plan({ format: 'wav', pcm: 'ima' }, info({ channels: 6, layout: '5.1' })).outChannels).toBe(2);
    // Las frecuencias raras se conservan en formatos sin pérdida.
    expect(plan({ format: 'flac' }, info({ sampleRate: 37800 })).outRate).toBe(37800);
  });

  it('WMA, AC3, MP2, AAC suelto y tono de iPhone', () => {
    expect(args({ format: 'wma', bitrate: 128 })).toContain('-c:a wmav2 -b:a 128k');
    expect(args({ format: 'wma' })).toContain('-f asf');
    expect(args({ format: 'ac3', bitrate: 192 })).toContain('-c:a ac3 -b:a 192k');
    expect(plan({ format: 'ac3' }, info({ sampleRate: 22050 })).outRate).toBe(32000);
    expect(plan({ format: 'mp2', bitrate: 32 }).bitrate).toBe(64);
    expect(args({ format: 'aac' })).toContain('-f adts');
    const tono = plan({ format: 'm4r' });
    expect(tono.end).toBe(40);
    expect(tono.outDuration).toBe(40);
    expect(args({ format: 'm4r' })).toContain('-f ipod');
  });

  it('sin recodificar copia el códec y avisa de los efectos', () => {
    const mp3 = info({ codec: 'mp3', bitDepth: null, sampleFmt: 'fltp' });
    const p = plan({ format: 'copy', fadeIn: 2 }, mp3, { overrides: { trimStart: 10, trimEnd: 20 } });
    expect(p.ext).toBe('mp3');
    expect(p.warnings.join()).toMatch(/no se aplican los efectos/);
    const a = args({ format: 'copy' }, mp3, { overrides: { trimStart: 10, trimEnd: 20 } });
    expect(a).toContain('-ss 10.000 -t 10.000 -i in.wav');
    expect(a).toContain('-c:a copy');
    expect(a).not.toContain('-af');
    expect(plan({ format: 'copy' }, info({ codec: 'vorbis' })).ext).toBe('ogg');
    expect(plan({ format: 'copy' }, info({ codec: 'pcm_s16be' })).ext).toBe('aiff');
    expect(plan({ format: 'copy' }, info({ codec: 'truehd' })).ext).toBe('mka');
  });

  it('todos los formatos dan una orden válida', () => {
    for (const f of FORMATS) {
      const a = args(switchFormat(normalizeSettings({}), f.id));
      expect(a).toMatch(/^-hide_banner/);
      expect(a).toMatch(/-y out\.\w+$/);
    }
  });
});

describe('canales y frecuencia', () => {
  it('mezcla a lo que admite el formato', () => {
    const p = plan({ format: 'mp3' }, info({ channels: 6, layout: '5.1' }));
    expect(p.outChannels).toBe(2);
    expect(p.notes.join()).toMatch(/estéreo/);
    expect(plan({ format: 'ac3' }, info({ channels: 6 })).outChannels).toBe(6);
  });
  it('separa e intercambia canales', () => {
    expect(args({ format: 'wav', channels: 'left' })).toContain('pan=mono|c0=c0');
    expect(args({ format: 'wav', channels: 'right' })).toContain('pan=mono|c0=c1');
    expect(args({ format: 'wav', channels: 'swap' })).toContain('pan=stereo|c0=c1|c1=c0');
    expect(args({ format: 'wav', channels: 'left' })).not.toContain('-ac');
    const mono = plan({ format: 'wav', channels: 'swap' }, info({ channels: 1 }));
    expect(mono.pan).toBeNull();
    expect(mono.notes.join()).toMatch(/mono/);
  });
});

describe('efectos', () => {
  it('cadena de atempo para cualquier velocidad', () => {
    expect(tempoChain(1)).toEqual([]);
    expect(tempoChain(1.5)).toEqual(['atempo=1.5']);
    expect(tempoChain(4)).toEqual(['atempo=2', 'atempo=2']);
    expect(tempoChain(3)).toEqual(['atempo=2', 'atempo=1.5']);
    expect(tempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5']);
  });

  it('pone los efectos en orden', () => {
    const s = normalizeSettings({
      format: 'mp3',
      fadeIn: 2,
      fadeOut: 3,
      highpass: 80,
      lowpass: 12000,
      denoise: 2,
      silenceMiddle: true,
      pitch: 12,
      speed: 2,
      dynamics: 1,
      volumeDb: -3,
    });
    const p = planJob({ settings: s, info: info(), fileName: 'a.wav', fileSize: 1 });
    const f = buildFilters(p, s, 'final');
    // Fundidos en tiempo del original: con ×2 duran el doble.
    expect(f[0]).toBe('afade=t=in:st=0:d=4');
    expect(f[1]).toBe('afade=t=out:st=174:d=6');
    expect(f).toContain('highpass=f=80');
    expect(f).toContain('afftdn=nr=12:nf=-45');
    expect(f.some((x) => x.startsWith('silenceremove=stop_periods=-1'))).toBe(true);
    expect(f).toContain('asetrate=88200');
    // Tono +12 (×2) y velocidad ×2 → atempo total 1.
    expect(f.some((x) => x.startsWith('atempo'))).toBe(false);
    expect(f.at(-2)).toMatch(/^acompressor/);
    expect(f.at(-1)).toBe('volume=-3dB');
    expect(p.outDuration).toBe(90);
  });

  it('acorta los fundidos que no caben', () => {
    const p = plan({ format: 'mp3', fadeIn: 8, fadeOut: 8 }, info(), { overrides: { trimEnd: 10 } });
    expect(p.fadeIn + p.fadeOut).toBeCloseTo(10);
  });

  it('normaliza por pico y por sonoridad', () => {
    const s = normalizeSettings({ format: 'wav', normalize: 'peak', peakTarget: -1 });
    const p = planJob({ settings: s, info: info(), fileName: 'a.wav', fileSize: 1 });
    expect(p.levelPass).toBe('peak');
    expect(levelArgs(p, s, 'in.wav').join(' ')).toContain('-af volumedetect -f null nulo');
    expect(buildFilters(p, s, 'final', { maxVolume: -6 })).toContain('volume=5dB');

    const l = normalizeSettings({ format: 'mp3', normalize: 'loudness', loudnessTarget: -16, truePeak: -1.5 });
    const pl = planJob({ settings: l, info: info(), fileName: 'a.wav', fileSize: 1 });
    expect(levelArgs(pl, l, 'in.wav').join(' ')).toContain('loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json');
    const f = buildFilters(pl, l, 'final', {
      loudness: { input_i: -27.6, input_tp: -4.5, input_lra: 18, input_thresh: -39.2, target_offset: 0.6 },
    });
    expect(f.join(',')).toContain('measured_I=-27.6:measured_TP=-4.5:measured_LRA=18:measured_thresh=-39.2:offset=0.6:linear=true');
    // loudnorm sale a 192 kHz: se vuelve a la frecuencia de salida.
    expect(f.at(-1)).toBe('aresample=44100');
  });

  it('añade dither al bajar a 16 bits', () => {
    const hi = info({ codec: 'pcm_s24le', bitDepth: 24, sampleFmt: 's32' });
    expect(args({ format: 'wav', pcm: 's16' }, hi)).toContain('aresample=44100:dither_method=triangular_hp');
    expect(args({ format: 'wav', pcm: 's16' })).not.toContain('dither');
    expect(args({ format: 'wav', pcm: 's24' }, hi)).not.toContain('dither');
  });

  it('busca silencios en el tramo elegido', () => {
    const s = normalizeSettings({ format: 'mp3', silenceStart: true, silenceThreshold: -45 });
    const p = planJob({ settings: s, info: info(), fileName: 'a.wav', fileSize: 1, overrides: { trimStart: 5 } });
    expect(p.needsSilencePass).toBe(true);
    expect(silenceArgs(p, s, 'in.wav').join(' ')).toBe('-hide_banner -ss 5.000 -i in.wav -map 0:a:0 -af silencedetect=noise=-45dB:d=0.1 -f null nulo');
    expect(planJob({ settings: s, info: info(), fileName: 'a.wav', fileSize: 1, silenceDone: true }).needsSilencePass).toBe(false);
  });
});

describe('etiquetas y carátula', () => {
  it('conserva, quita y escribe etiquetas', () => {
    expect(args({ format: 'mp3', keepTags: true })).toContain('-map_metadata 0');
    expect(args({ format: 'mp3', keepTags: false })).toContain('-map_metadata -1 -map_metadata:s:a -1');
    const a = args({ format: 'mp3', tags: { artist: 'Grupo', album: '' } }, info(), { overrides: { tags: { title: 'Uno' } } });
    expect(a).toContain('-metadata artist=Grupo');
    expect(a).not.toContain('album=');
    const withTitle = finalArgs(
      plan({ format: 'mp3' }),
      normalizeSettings({ format: 'mp3' }),
      info(),
      { input: 'i', output: 'o.mp3' },
      undefined,
      { title: 'Uno' },
    ).join(' ');
    expect(withTitle).toContain('-metadata title=Uno');
  });

  it('en Ogg las etiquetas van en la pista', () => {
    const src = info({}, { tags: { title: 'Global' } });
    const a = args({ format: 'ogg', tags: { artist: 'X' } }, src);
    expect(a).toContain('-map_metadata:s:a:0 0:g');
    expect(a).toContain('-metadata:s:a:0 artist=X');
    // De Ogg (etiquetas en la pista) a MP3: se pasan al archivo.
    const ogg = info({ codec: 'vorbis', tags: { title: 'Pista' } }, { tags: {} });
    expect(args({ format: 'mp3' }, ogg)).toContain('-map_metadata 0:s:a:0');
  });

  it('carátula del original o una nueva', () => {
    const withCover = info({}, { coverIndex: 0 });
    expect(args({ format: 'mp3' }, withCover)).toContain('-map 0:a:0 -map 0:v:0');
    expect(args({ format: 'mp3' }, withCover)).toContain('-c:v copy -disposition:v:0 attached_pic');
    expect(args({ format: 'ogg' }, withCover)).not.toContain('0:v');
    expect(args({ format: 'mp3', keepCover: false }, withCover)).not.toContain('0:v');
    const img = args({ format: 'flac' }, info(), { coverImage: true });
    expect(img).toContain('-i in.wav -i cover.png -map 0:a:0 -map 1:v:0');
  });
});

describe('tramo y tamaño', () => {
  it('recorta y calcula duraciones', () => {
    const p = plan({ format: 'mp3', speed: 1.5 }, info(), { overrides: { trimStart: 30, trimEnd: 120 } });
    expect(p.segDuration).toBe(90);
    expect(p.outDuration).toBe(60);
    expect(args({ format: 'mp3' }, info(), { overrides: { trimStart: 30, trimEnd: 120 } })).toContain('-ss 30.000 -t 90.000');
    expect(plan({}, info(), { overrides: { trimStart: 500 } }).warnings.join()).toMatch(/inicio del recorte/);
    expect(plan({}, info(), { overrides: { trimStart: 50, trimEnd: 40 } }).warnings.join()).toMatch(/final del recorte/);
  });

  it('estima el tamaño', () => {
    // 3 min a 192 kbps ≈ 4,3 MB
    expect(plan({ format: 'mp3', bitrate: 192 }).estimate! / 1e6).toBeCloseTo(4.32, 1);
    // WAV 16 bits estéreo 44,1 kHz: 10,58 MB/min
    expect(plan({ format: 'wav', pcm: 's16' }).estimate! / 1e6).toBeCloseTo(31.75, 1);
    expect(plan({ format: 'wav', pcm: 's16', channels: 'mono' }).estimate! / 1e6).toBeCloseTo(15.88, 1);
    expect(plan({ format: 'flac' }).estimate!).toBeLessThan(plan({ format: 'wav' }).estimate!);
    expect(plan({ format: 'mp3', mode: 'vbr', vbrQuality: 0 }).estimate!).toBeGreaterThan(plan({ format: 'mp3', mode: 'vbr', vbrQuality: 9 }).estimate!);
  });

  it('nombres de salida', () => {
    const p = plan({ format: 'mp3', bitrate: 192 });
    expect(outputName('{nombre}', 'tema.wav', p, 0)).toBe('tema.mp3');
    expect(outputName('{n} - {nombre} ({calidad})', 'tema.wav', p, 2)).toBe('03 - tema (192k).mp3');
    expect(outputName('{nombre} {formato}', 'a:b.wav', p, 0)).toBe('a_b MP3.mp3');
    const used = new Set<string>();
    expect(uniqueName('a.mp3', used)).toBe('a.mp3');
    expect(uniqueName('A.mp3', used)).toBe('A (2).mp3');
  });
});

describe('ajustes', () => {
  it('normaliza al cambiar de formato', () => {
    const s = switchFormat(normalizeSettings({ format: 'mp3', bitrate: 320 }), 'opus');
    expect(s.bitrate).toBe(320);
    expect(s.mode).toBe('cbr');
    const w = switchFormat(normalizeSettings({ format: 'mp3', bitrate: 320 }), 'wma');
    expect(w.bitrate).toBe(128);
    expect(normalizeSettings({ format: 'opus', sampleRate: 44100 }).sampleRate).toBe(0);
    expect(normalizeSettings({ speed: 9 }).speed).toBe(4);
    // Opus en el navegador: tramas de hasta 20 ms y esfuerzo hasta 4.
    expect(normalizeSettings({ format: 'opus', opusFrame: 60 }).opusFrame).toBe(20);
    expect(normalizeSettings({ format: 'opus', encoderLevel: 10 }).encoderLevel).toBe(-1);
  });

  it('los perfiles conservan etiquetas y nombre', () => {
    const base = normalizeSettings({ tags: { artist: 'Yo' }, nameTemplate: '{n} {nombre}', volumeDb: 5 });
    const p = applyPreset(base, BUILT_IN_PRESETS.find((x) => x.id === 'podcast')!);
    expect(p.format).toBe('mp3');
    expect(p.channels).toBe('mono');
    expect(p.tags.artist).toBe('Yo');
    expect(p.nameTemplate).toBe('{n} {nombre}');
    expect(p.volumeDb).toBe(0);
    for (const preset of BUILT_IN_PRESETS) expect(() => planJob({ settings: applyPreset(base, preset), info: info(), fileName: 'x.wav', fileSize: 1 })).not.toThrow();
  });
});

describe('comprimir', () => {
  const mp3 = info({ codec: 'mp3', bitrate: 320, bitDepth: null, sampleFmt: 'fltp' }, { bitrate: 320 });

  it('mantiene el tipo de formato en automático', () => {
    expect(compressSettings(normalizeSettings({}), mp3, 7_200_000, DEFAULT_COMPRESS).settings.format).toBe('mp3');
    expect(compressSettings(normalizeSettings({}), info({ codec: 'aac', bitrate: 256 }), 1, DEFAULT_COMPRESS).settings.format).toBe('m4a');
    expect(compressSettings(normalizeSettings({}), info(), 1, DEFAULT_COMPRESS).settings.format).toBe('mp3');
  });

  it('elige la tasa por nivel y para voz', () => {
    expect(compressSettings(normalizeSettings({}), mp3, 1, { ...DEFAULT_COMPRESS, level: 3 }).settings.bitrate).toBe(160);
    const voice = compressSettings(normalizeSettings({}), mp3, 1, { ...DEFAULT_COMPRESS, content: 'voice', level: 4, format: 'opus' });
    expect(voice.settings.channels).toBe('mono');
    expect(voice.settings.bitrate).toBe(24);
    expect(voice.settings.sampleRate).toBe(16000);
  });

  it('llega a un tamaño objetivo', () => {
    // 180 s en 2 MB → unos 91 kbps → 80 kbps
    const c = compressSettings(normalizeSettings({}), mp3, 7_200_000, { ...DEFAULT_COMPRESS, target: 'size', targetMB: 2 });
    expect(c.settings.bitrate).toBe(80);
    const p = planJob({ settings: c.settings, info: mp3, fileName: 'a.mp3', fileSize: 7_200_000 });
    expect(p.estimate!).toBeLessThanOrEqual(2 * 1024 * 1024);
    const pct = compressSettings(normalizeSettings({}), mp3, 7_200_000, { ...DEFAULT_COMPRESS, target: 'percent', percent: 50 });
    expect(planJob({ settings: pct.settings, info: mp3, fileName: 'a.mp3', fileSize: 7_200_000 }).estimate!).toBeLessThanOrEqual(3_600_000);
  });

  it('avisa si no se llega o si ya estaba comprimido', () => {
    const tiny = compressSettings(normalizeSettings({}), mp3, 7_200_000, { ...DEFAULT_COMPRESS, target: 'size', targetMB: 0.1 });
    expect(tiny.notes.join()).toMatch(/No se puede llegar/);
    const small = info({ codec: 'mp3', bitrate: 128 }, { bitrate: 128 });
    const c = compressSettings(normalizeSettings({}), small, 2_900_000, { ...DEFAULT_COMPRESS, level: 1 });
    expect(c.settings.bitrate).toBeLessThan(128);
    expect(c.notes.join()).toMatch(/Ya estaba comprimido/);
  });

  it('FLAC sin pérdida conserva las etiquetas elegidas', () => {
    const c = compressSettings(normalizeSettings({ keepTags: false }), info(), 1, { ...DEFAULT_COMPRESS, format: 'flac' });
    expect(c.settings.format).toBe('flac');
    expect(c.settings.keepTags).toBe(false);
    expect(compressSettings(normalizeSettings({}), mp3, 1, { ...DEFAULT_COMPRESS, format: 'flac' }).notes.join()).toMatch(/ocupará más/);
  });
});
