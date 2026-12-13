import { describe, expect, it } from 'vitest';
import {
  channelsOfLayout,
  edgeSilence,
  effectiveTags,
  explainError,
  parseLoudnorm,
  parseMaxVolume,
  parseProbeJson,
  parseProgressTime,
  parseSilences,
  readTag,
} from './probe';

const MP3_WITH_COVER = JSON.stringify({
  streams: [
    {
      index: 0,
      codec_name: 'mp3',
      codec_long_name: 'MP3 (MPEG audio layer 3)',
      codec_type: 'audio',
      sample_fmt: 'fltp',
      sample_rate: '44100',
      channels: 2,
      channel_layout: 'stereo',
      bit_rate: '320000',
      duration: '205.035',
      disposition: { attached_pic: 0 },
    },
    {
      index: 1,
      codec_name: 'mjpeg',
      codec_type: 'video',
      disposition: { attached_pic: 1 },
      tags: { comment: 'Cover (front)' },
    },
  ],
  format: {
    format_name: 'mp3',
    format_long_name: 'MP2/3 (MPEG audio layer 2/3)',
    duration: '205.035102',
    bit_rate: '321456',
    tags: { title: 'Canción', artist: 'Grupo', TRACK: '3' },
  },
});

describe('ffprobe', () => {
  it('lee un MP3 con carátula', () => {
    const info = parseProbeJson(MP3_WITH_COVER)!;
    expect(info.container).toBe('mp3');
    expect(info.duration).toBeCloseTo(205.035);
    expect(info.bitrate).toBe(321);
    expect(info.coverIndex).toBe(0);
    expect(info.hasVideo).toBe(false);
    const a = info.audio[0];
    expect(a.codec).toBe('mp3');
    expect(a.sampleRate).toBe(44100);
    expect(a.channels).toBe(2);
    expect(a.bitrate).toBe(320);
    expect(a.bitDepth).toBeNull();
    expect(info.tags.track).toBe('3');
    expect(readTag(effectiveTags(info), 'title')).toBe('Canción');
  });

  it('lee la profundidad de FLAC y PCM', () => {
    const flac = parseProbeJson(
      JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: 'flac', sample_fmt: 's32', bits_per_raw_sample: '24', sample_rate: '96000', channels: 2 }], format: {} }),
    )!;
    expect(flac.audio[0].bitDepth).toBe(24);
    const wav = parseProbeJson(JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '44100', channels: 1 }], format: {} }))!;
    expect(wav.audio[0].bitDepth).toBe(16);
    const flac16 = parseProbeJson(JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: 'flac', sample_fmt: 's16' }], format: {} }))!;
    expect(flac16.audio[0].bitDepth).toBe(16);
  });

  it('distingue un vídeo y las etiquetas de Ogg en la pista', () => {
    const v = parseProbeJson(
      JSON.stringify({
        streams: [
          { codec_type: 'video', codec_name: 'h264', disposition: { attached_pic: 0 } },
          { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 6, channel_layout: '5.1' },
          { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channel_layout: 'stereo', tags: { language: 'spa' } },
        ],
        format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '60' },
      }),
    )!;
    expect(v.hasVideo).toBe(true);
    expect(v.coverIndex).toBeNull();
    expect(v.audio).toHaveLength(2);
    expect(v.audio[1].channels).toBe(2);
    expect(v.audio[1].language).toBe('spa');

    const ogg = parseProbeJson(
      JSON.stringify({
        streams: [{ codec_type: 'audio', codec_name: 'vorbis', tags: { TITLE: 'Hola', ARTIST: 'Yo', encoder: 'Lavc' } }],
        format: { format_name: 'ogg', tags: {} },
      }),
    )!;
    expect(readTag(effectiveTags(ogg), 'artist')).toBe('Yo');
  });

  it('rechaza lo que no tiene audio', () => {
    expect(parseProbeJson('{"streams":[{"codec_type":"video"}],"format":{}}')).toBeNull();
    expect(parseProbeJson('no es json')).toBeNull();
  });

  it('cuenta canales por disposición', () => {
    expect(channelsOfLayout('5.1(side)')).toBe(6);
    expect(channelsOfLayout('7.1')).toBe(8);
    expect(channelsOfLayout('3 channels')).toBe(3);
  });
});

describe('análisis', () => {
  it('silencios al principio y al final', () => {
    const lines = [
      '[silencedetect @ 0x1] silence_start: 0',
      '[silencedetect @ 0x1] silence_end: 0.512 | silence_duration: 0.512',
      '[silencedetect @ 0x1] silence_start: 1.8',
      '[silencedetect @ 0x1] silence_end: 2.1 | silence_duration: 0.3',
      '[silencedetect @ 0x1] silence_start: 2.502',
    ];
    const ev = parseSilences(lines);
    expect(ev).toHaveLength(3);
    const e = edgeSilence(ev, 3);
    expect(e.lead).toBeCloseTo(0.512);
    expect(e.trailStart).toBeCloseTo(2.502);
    expect(e.allSilent).toBe(false);
  });

  it('silencio final que llega justo al final', () => {
    const e = edgeSilence([{ start: 2.5, end: 2.99 }], 3);
    expect(e.lead).toBe(0);
    expect(e.trailStart).toBe(2.5);
  });

  it('todo silencio', () => {
    expect(edgeSilence([{ start: 0, end: null }], 3).allSilent).toBe(true);
  });

  it('pico de volumedetect', () => {
    expect(parseMaxVolume(['[Parsed_volumedetect_0 @ 0x] mean_volume: -20.1 dB', '[Parsed_volumedetect_0 @ 0x] max_volume: -3.5 dB'])).toBe(-3.5);
    expect(parseMaxVolume(['max_volume: -inf dB'])).toBeNull();
  });

  it('medidas de loudnorm', () => {
    const lines = [
      '[Parsed_loudnorm_1 @ 0x5] ',
      '{',
      '\t"input_i" : "-27.61",',
      '\t"input_tp" : "-4.47",',
      '\t"input_lra" : "18.06",',
      '\t"input_thresh" : "-39.20",',
      '\t"output_i" : "-16.58",',
      '\t"normalization_type" : "dynamic",',
      '\t"target_offset" : "0.58"',
      '}',
    ];
    expect(parseLoudnorm(lines)).toEqual({ input_i: -27.61, input_tp: -4.47, input_lra: 18.06, input_thresh: -39.2, target_offset: 0.58 });
    expect(parseLoudnorm(['{', '"input_i" : "-inf",', '"input_tp":"-inf","input_lra":"0","input_thresh":"-70","target_offset":"0"', '}'])).toBeNull();
  });

  it('progreso y errores', () => {
    expect(parseProgressTime('size=     256kB time=00:01:02.50 bitrate= 33.5kbits/s speed=12x')).toBeCloseTo(62.5);
    expect(parseProgressTime('nada')).toBeNull();
    expect(explainError(['x', 'in.mp3: Invalid data found when processing input'])).toMatch(/no es un audio/);
  });
});
