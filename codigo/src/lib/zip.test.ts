import { describe, expect, it } from 'vitest';
import { crc32, makeZip } from './zip';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('crc32', () => {
  it('coincide con el valor de referencia', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
  it('se puede calcular por trozos', () => {
    const whole = crc32(bytes('Conversor de audio'));
    expect(crc32(bytes(' de audio'), crc32(bytes('Conversor')))).toBe(whole);
  });
});

describe('makeZip', () => {
  it('escribe cabeceras, directorio central y cierre coherentes', async () => {
    const files = [
      { name: 'música ñ.mp3', data: bytes('abc') },
      { name: 'b.wav', data: new Uint8Array(1000).fill(7) },
    ];
    const blob = makeZip(files);
    expect(blob.type).toBe('application/zip');
    const buf = new Uint8Array(await blob.arrayBuffer());
    const v = new DataView(buf.buffer);

    const end = buf.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const cdSize = v.getUint32(end + 12, true);
    const cdOffset = v.getUint32(end + 16, true);
    expect(cdOffset + cdSize).toBe(end);

    let pos = cdOffset;
    for (const f of files) {
      expect(v.getUint32(pos, true)).toBe(0x02014b50);
      expect(v.getUint16(pos + 8, true) & 0x0800).toBe(0x0800);
      expect(v.getUint32(pos + 16, true)).toBe(crc32(f.data));
      expect(v.getUint32(pos + 20, true)).toBe(f.data.length);
      const nameLen = v.getUint16(pos + 28, true);
      const local = v.getUint32(pos + 42, true);
      expect(new TextDecoder().decode(buf.subarray(pos + 46, pos + 46 + nameLen))).toBe(f.name);
      expect(v.getUint32(local, true)).toBe(0x04034b50);
      const start = local + 30 + v.getUint16(local + 26, true);
      expect(Array.from(buf.subarray(start, start + f.data.length))).toEqual(Array.from(f.data));
      pos += 46 + nameLen;
    }
  });

  it('un ZIP sin archivos solo tiene el cierre', async () => {
    const buf = new Uint8Array(await makeZip([]).arrayBuffer());
    expect(buf.length).toBe(22);
  });
});
