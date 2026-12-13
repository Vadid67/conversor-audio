import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIP, frameSize, parseClipVideo, planClip, type ClipPicture, type ClipVideo } from './clip';

const video: ClipVideo = { duration: 20, codec: 'h264', width: 1920, height: 1080, fps: 30, hasAudio: true };
const asVideo = (over: Partial<ClipVideo> = {}): ClipPicture => ({ kind: 'video', path: '/entrada/video.mp4', info: { ...video, ...over } });
const image: ClipPicture = { kind: 'image', path: '/entrada/fondo.png', width: 1080, height: 1920 };
const song = { duration: 200, codec: 'mp3' };
const plan = (picture: ClipPicture, opts: Partial<typeof DEFAULT_CLIP> = {}, s = song) => planClip({ picture, song: s, songPath: '/entrada/cancion.mp3', opts: { ...DEFAULT_CLIP, ...opts } });
const argsOf = (p: ReturnType<typeof plan>, i = p.steps.length - 1) => p.steps[i].args.join(' ');

describe('frameSize', () => {
  it('da los tamaños de cada pantalla', () => {
    expect(frameSize('horizontal', 1080, video)).toEqual({ width: 1920, height: 1080 });
    expect(frameSize('vertical', 720, video)).toEqual({ width: 720, height: 1280 });
    expect(frameSize('square', 1080, video)).toEqual({ width: 1080, height: 1080 });
  });
  it('«como está» conserva la forma, no amplía y usa números pares', () => {
    expect(frameSize('original', 1080, { width: 4000, height: 3000 })).toEqual({ width: 1440, height: 1080 });
    expect(frameSize('original', 1080, { width: 641, height: 359 })).toEqual({ width: 642, height: 360 });
  });
});

describe('planClip con vídeo', () => {
  it('copia la imagen y repite el vídeo hasta que acaba la canción', () => {
    const p = plan(asVideo());
    expect(p.copyVideo).toBe(true);
    expect(p.seconds).toBe(200);
    expect(argsOf(p)).toContain('-stream_loop -1 -i /entrada/video.mp4');
    expect(argsOf(p)).toContain('-map 0:v:0 -map 1:a:0 -c:v copy');
    expect(argsOf(p)).toContain('-t 200.000');
    expect(argsOf(p)).toContain('-map_metadata 1');
  });
  it('con «lo que el vídeo» corta la canción', () => {
    const p = plan(asVideo(), { length: 'video' });
    expect(p.seconds).toBe(20);
    expect(argsOf(p)).not.toContain('-stream_loop');
    expect(p.notes.join(' ')).toContain('La canción se corta');
  });
  it('etiqueta el HEVC del iPhone para que se vea', () => {
    expect(argsOf(plan(asVideo({ codec: 'hevc' })))).toContain('-tag:v hvc1');
  });
  it('rehace la imagen si cambia la forma o el códec no vale para MP4', () => {
    const vertical = plan(asVideo(), { frame: 'vertical' });
    expect(vertical.copyVideo).toBe(false);
    expect(argsOf(vertical)).toContain('libx264');
    expect(argsOf(vertical)).toContain('boxblur');
    expect([vertical.width, vertical.height]).toEqual([1080, 1920]);
    expect(plan(asVideo({ codec: 'vp8' })).copyVideo).toBe(false);
  });
  it('mezcla el sonido del vídeo solo si se pide y lo tiene', () => {
    expect(argsOf(plan(asVideo(), { videoSound: 'mix', videoVolume: 40 }))).toContain('volume=0.40');
    expect(argsOf(plan(asVideo({ hasAudio: false }), { videoSound: 'mix' }))).not.toContain('amix');
  });
  it('copia la canción si ya es AAC y no se le toca', () => {
    const aac = { duration: 200, codec: 'aac' };
    expect(argsOf(plan(asVideo(), {}, aac))).toContain('-c:a copy');
    expect(argsOf(plan(asVideo(), { fade: true }, aac))).toContain('-c:a aac');
  });
  it('recorta el principio de la canción y la retrasa', () => {
    const p = plan(asVideo(), { songStart: '0:30', songDelay: '2,5' });
    expect(p.seconds).toBeCloseTo(172.5);
    expect(argsOf(p)).toContain('-ss 30.000 -i /entrada/cancion.mp3');
    expect(argsOf(p)).toContain('adelay=2500:all=1');
  });
  it('avisa de tiempos imposibles', () => {
    expect(() => plan(asVideo(), { songStart: '5:00' })).toThrow('no puede empezar');
    expect(() => plan(asVideo(), { songStart: 'abc' })).toThrow('No entiendo');
    expect(() => plan(asVideo(), { songDelay: '30', length: 'video' })).toThrow('ya ha terminado');
  });
});

describe('planClip con foto', () => {
  it('codifica unos segundos y los repite sin recodificar', () => {
    const p = plan(image);
    expect(p.steps).toHaveLength(2);
    expect(argsOf(p, 0)).toContain('-loop 1');
    expect(argsOf(p, 0)).toContain('-t 5');
    expect(argsOf(p, 1)).toContain('-stream_loop -1 -i foto.mp4');
    expect(argsOf(p, 1)).toContain('-c:v copy');
    expect(p.seconds).toBe(200);
  });
});

describe('parseClipVideo', () => {
  const json = (stream: object, format: object = { duration: '12.5' }) => JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, avg_frame_rate: '30000/1001', ...stream }, { codec_type: 'audio' }], format });
  it('gira las medidas de los vídeos grabados en vertical', () => {
    const v = parseClipVideo(json({ side_data_list: [{ rotation: -90 }] }))!;
    expect([v.width, v.height, v.hasAudio]).toEqual([1080, 1920, true]);
    expect(v.fps).toBeCloseTo(29.97, 1);
  });
  it('rechaza lo que no es un vídeo', () => {
    expect(parseClipVideo(json({ disposition: { attached_pic: 1 } }))).toBeNull();
    expect(parseClipVideo('nada')).toBeNull();
  });
});
