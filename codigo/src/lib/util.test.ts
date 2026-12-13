import { describe, expect, it } from 'vitest';
import { baseName, extension, ffSeconds, formatBytes, formatChange, formatTime, parseClock, parseTime, safeFileName } from './util';
import { crc32, makeZip } from './zip';

describe('tiempos', () => {
  it('entiende lo que escribe el usuario', () => {
    expect(parseTime('83')).toBe(83);
    expect(parseTime('83,5')).toBe(83.5);
    expect(parseTime('1:23')).toBe(83);
    expect(parseTime('1:23.4')).toBeCloseTo(83.4);
    expect(parseTime('01:02:03')).toBe(3723);
    expect(parseTime('90:00')).toBe(5400);
    expect(parseTime('')).toBeNull();
    expect(parseTime('abc')).toBeNull();
    expect(parseTime('1:75')).toBeNull();
  });
  it('lee los tiempos de ffmpeg', () => {
    expect(parseClock('00:03:25.04')).toBeCloseTo(205.04);
    expect(parseClock('-00:00:01.50')).toBeCloseTo(-1.5);
  });
  it('escribe tiempos', () => {
    expect(formatTime(205)).toBe('3:25');
    expect(formatTime(3723)).toBe('1:02:03');
    expect(formatTime(83.45, 1)).toBe('1:23,5');
    expect(formatTime(null)).toBe('—');
    expect(ffSeconds(1 / 3)).toBe('0.333');
  });
});

describe('tamaños y nombres', () => {
  it('formatea como Windows', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatChange(100, 28)).toBe('−72 %');
    expect(formatChange(100, 115)).toBe('+15 %');
  });
  it('limpia nombres de archivo', () => {
    expect(safeFileName('a/b:c*?"<>|.  ')).toBe('a_b_c______');
    expect(safeFileName('   ')).toBe('audio');
    expect(baseName('canción.final.mp3')).toBe('canción.final');
    expect(extension('Tema.FLAC')).toBe('flac');
    expect(extension('sinextension')).toBe('');
  });
});

describe('zip', () => {
  it('calcula el CRC-32 estándar', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('crea un ZIP con nombres UTF-8', async () => {
    const zip = makeZip([
      { name: 'canción.mp3', data: new Uint8Array([1, 2, 3]) },
      { name: 'b.wav', data: new Uint8Array([4, 5]) },
    ]);
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const v = new DataView(bytes.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint16(6, true) & 0x0800).toBe(0x0800);
    // Registro final: 2 entradas.
    const end = bytes.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const cdOffset = v.getUint32(end + 16, true);
    expect(v.getUint32(cdOffset, true)).toBe(0x02014b50);
  });
});
