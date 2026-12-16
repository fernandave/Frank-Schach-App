/**
 * Entpacken von zstd-Dateien mit mehreren Frames.
 *
 * Warum nicht einfach zlib.createZstdDecompress()? Node entpackt damit nur
 * den ERSTEN Frame und liefert bei einem vorangestellten "skippable frame"
 * gar nichts (getestet mit Node 22). Die Lichess-Puzzle-Datei ist aber
 * parallel gepackt (pzstd): viele Frames, vor jedem ein skippable frame.
 *
 * Deshalb werden die Frame-Grenzen hier selbst anhand der Header bestimmt
 * (Format nach RFC 8878) und jeder Frame einzeln entpackt.
 */
import zlib from 'node:zlib';

const ZSTD_MAGIC = 0xfd2fb528;
/** Skippable frames: 0x184D2A50 bis 0x184D2A5F */
const SKIPPABLE_MASK = 0xfffffff0;
const SKIPPABLE_MAGIC = 0x184d2a50;

/**
 * Länge des vollständigen Frames ab `offset` in Bytes, oder null, wenn der
 * Puffer dafür noch nicht genug Daten enthält.
 */
export function frameLength(buf: Buffer, offset: number): number | null {
  if (buf.length - offset < 8) return null;
  const magic = buf.readUInt32LE(offset);

  if ((magic & SKIPPABLE_MASK) >>> 0 === SKIPPABLE_MAGIC) {
    const len = 8 + buf.readUInt32LE(offset + 4);
    return buf.length - offset >= len ? len : null;
  }
  if (magic !== ZSTD_MAGIC) throw new Error(`Keine zstd-Daten an Position ${offset} (Magic 0x${magic.toString(16)})`);

  // Frame-Header
  const fhd = buf[offset + 4]!;
  const fcsFlag = fhd >> 6;
  const singleSegment = (fhd >> 5) & 1;
  const hasChecksum = (fhd >> 2) & 1;
  const didSize = [0, 1, 2, 4][fhd & 3]!;
  const fcsSize = [singleSegment ? 1 : 0, 2, 4, 8][fcsFlag]!;
  let pos = offset + 5 + (singleSegment ? 0 : 1) + didSize + fcsSize;

  // Blöcke: je 3 Byte Header (Bit 0 = letzter Block, Bits 1–2 = Typ, Rest = Größe)
  for (;;) {
    if (pos + 3 > buf.length) return null;
    const header = buf[pos]! | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16);
    const last = header & 1;
    const type = (header >> 1) & 3;
    const size = header >>> 3;
    if (type === 3) throw new Error('Ungültiger zstd-Block (reservierter Typ)');
    pos += 3 + (type === 1 ? 1 : size); // Typ 1 (RLE) speichert nur ein Byte
    if (last) break;
  }
  if (hasChecksum) pos += 4;
  return pos <= buf.length ? pos - offset : null;
}

/** Entpackt einen Strom aus zstd-Frames; liefert die entpackten Daten Frame für Frame. */
export async function* decompressZstdFrames(chunks: AsyncIterable<Buffer | Uint8Array>): AsyncGenerator<Buffer> {
  let buf: Buffer = Buffer.alloc(0);
  for await (const chunk of chunks) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    let offset = 0;
    for (let len = frameLength(buf, offset); len !== null; len = frameLength(buf, offset)) {
      const magic = buf.readUInt32LE(offset);
      if (magic === ZSTD_MAGIC) yield zlib.zstdDecompressSync(buf.subarray(offset, offset + len));
      offset += len;
    }
    buf = buf.subarray(offset);
  }
  if (buf.length) throw new Error(`zstd-Datei endet mitten in einem Frame (${buf.length} Bytes übrig)`);
}

/** Zerlegt einen Byte-Strom (UTF-8) in Zeilen ohne Zeilenumbruch. */
export async function* splitLines(chunks: AsyncIterable<Buffer | Uint8Array | string>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8');
  let rest = '';
  for await (const chunk of chunks) {
    rest += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop()!;
    for (const line of lines) yield line.endsWith('\r') ? line.slice(0, -1) : line;
  }
  rest += decoder.decode();
  if (rest) yield rest;
}
