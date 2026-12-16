import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decompressZstdFrames, frameLength, splitLines } from '../src/lib/zstd.js';

/** Skippable frame wie bei pzstd: 4 Byte Nutzlast (Größe des folgenden Frames). */
function skippable(payloadValue: number): Buffer {
  const b = Buffer.alloc(12);
  b.writeUInt32LE(0x184d2a50, 0);
  b.writeUInt32LE(4, 4);
  b.writeUInt32LE(payloadValue, 8);
  return b;
}

async function* chunked(buf: Buffer, size: number) {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size);
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('zstd mit mehreren Frames', () => {
  const text1 = 'PuzzleId,FEN\n' + 'a,b\n'.repeat(5000);
  const text2 = 'c,d\n'.repeat(3000);
  const f1 = zlib.zstdCompressSync(Buffer.from(text1));
  const f2 = zlib.zstdCompressSync(Buffer.from(text2));
  // Mit Prüfsumme (setzt ein anderes Header-Flag)
  const f3 = zlib.zstdCompressSync(Buffer.from('e,f\n'), {
    params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 },
  });
  const file = Buffer.concat([skippable(f1.length), f1, skippable(f2.length), f2, f3]);

  it('bestimmt die Länge eines Frames aus den Headern', () => {
    expect(frameLength(f1, 0)).toBe(f1.length);
    expect(frameLength(f3, 0)).toBe(f3.length);
    expect(frameLength(file, 0)).toBe(12);
    expect(frameLength(f1.subarray(0, f1.length - 1), 0)).toBeNull();
  });

  it('entpackt alle Frames, auch wenn die Chunks mitten in Frames enden', async () => {
    for (const size of [7, 1000, file.length]) {
      const parts = await collect(decompressZstdFrames(chunked(file, size)));
      expect(Buffer.concat(parts).toString()).toBe(text1 + text2 + 'e,f\n');
    }
  });

  it('meldet abgeschnittene Dateien und fremde Daten', async () => {
    await expect(collect(decompressZstdFrames(chunked(file.subarray(0, file.length - 3), 100)))).rejects.toThrow(/mitten in einem Frame/);
    await expect(collect(decompressZstdFrames(chunked(Buffer.from('kein zstd hier'), 100)))).rejects.toThrow(/Keine zstd-Daten/);
  });
});

describe('splitLines', () => {
  it('teilt Zeilen über Chunk-Grenzen und Umlaute hinweg', async () => {
    const data = Buffer.from('eins\r\nzwei Ä\ndrei');
    expect(await collect(splitLines(chunked(data, 3)))).toEqual(['eins', 'zwei Ä', 'drei']);
  });
});
