/**
 * Just enough ZIP to archive one combat log per file and read it back.
 *
 * A finished combat log compresses about 12:1, and a month of play is a couple of gigabytes, so old
 * logs are kept as zips rather than deleted. Plain ZIP (deflate, one entry) is used because Windows
 * opens it with a double-click, which matters to anyone whose other tools want the raw text back.
 *
 * Reading goes through the central directory, so zips made by Explorer, 7-Zip or anything else
 * that writes a data descriptor are read the same way. ZIP64 is not supported: an entry of 4 GiB or
 * more is refused on both sides rather than written in a form other tools may misread.
 */
import { closeSync, createReadStream, createWriteStream, fstatSync, fsyncSync, openSync, readSync, writeSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as zlib from 'node:zlib';
import { createDeflateRaw, createInflateRaw } from 'node:zlib';

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const MAX32 = 0xffffffff;

/** zlib.crc32 is Node 22.2+; the agent runs on 24. */
const crc32 = (zlib as unknown as { crc32(data: Uint8Array, value?: number): number }).crc32;

export interface ZipEntry {
  name: string;
  /** 0 = stored, 8 = deflate */
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

function dosDateTime(ms: number): { time: number; date: number } {
  const d = new Date(ms);
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** The entries in a zip's central directory. Throws on anything that is not a readable zip. */
export function readZipEntries(zipPath: string): ZipEntry[] {
  const fd = openSync(zipPath, 'r');
  try {
    const size = fstatSync(fd).size;
    // The end record is 22 bytes plus a comment of at most 65535.
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdSize === MAX32 || cdOffset === MAX32) throw new Error('zip64 archives are not supported');
    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== CENTRAL_SIG) throw new Error('corrupt zip central directory');
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      const compressedSize = cd.readUInt32LE(p + 20);
      const uncompressed = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localHeaderOffset = cd.readUInt32LE(p + 42);
      if (compressedSize === MAX32 || uncompressed === MAX32 || localHeaderOffset === MAX32) {
        throw new Error('zip64 archives are not supported');
      }
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      out.push({ name, method, crc, compressedSize, size: uncompressed, localHeaderOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    closeSync(fd);
  }
}

/** The combat log inside an archive: the first .txt entry, or the only entry. */
export function logEntry(zipPath: string): ZipEntry {
  const entries = readZipEntries(zipPath).filter((e) => !e.name.endsWith('/'));
  const entry = entries.find((e) => /\.txt$/i.test(e.name)) ?? (entries.length === 1 ? entries[0] : undefined);
  if (!entry) throw new Error('no combat log inside the archive');
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`unsupported zip compression method ${entry.method}`);
  return entry;
}

/** The entry's uncompressed bytes as a stream. */
export function openZipEntry(zipPath: string, entry: ZipEntry): Readable {
  const fd = openSync(zipPath, 'r');
  let dataStart: number;
  try {
    const head = Buffer.alloc(30);
    readSync(fd, head, 0, 30, entry.localHeaderOffset);
    if (head.readUInt32LE(0) !== LOCAL_SIG) throw new Error('corrupt zip local header');
    dataStart = entry.localHeaderOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  } finally {
    closeSync(fd);
  }
  if (entry.compressedSize === 0) return Readable.from([]);
  const raw = createReadStream(zipPath, { start: dataStart, end: dataStart + entry.compressedSize - 1 });
  if (entry.method === 0) return raw;
  const inflate = createInflateRaw();
  raw.on('error', (err) => inflate.destroy(err));
  return raw.pipe(inflate);
}

/**
 * Bytes [start, start + maxBytes) of the entry (maxBytes 0 = to the end). A deflate stream cannot
 * seek, so the bytes before `start` are inflated and dropped; archived logs are complete, so the
 * scanner only ever reads them from the top anyway.
 */
export async function* readZipEntryRange(
  zipPath: string,
  start: number,
  maxBytes: number,
): AsyncGenerator<Buffer> {
  const stream = openZipEntry(zipPath, logEntry(zipPath));
  let pos = 0;
  const end = maxBytes > 0 ? start + maxBytes : Infinity;
  try {
    for await (const c of stream) {
      const chunk = c as Buffer;
      const from = Math.max(0, start - pos);
      const to = Math.min(chunk.length, end - pos);
      pos += chunk.length;
      if (to > from) yield chunk.subarray(from, to);
      if (pos >= end) break;
    }
  } finally {
    stream.destroy();
  }
}

/** Length and CRC-32 of a stream. */
export async function streamDigest(
  stream: Readable,
  onBytes?: (n: number) => void,
): Promise<{ size: number; crc: number }> {
  let size = 0;
  let crc = 0;
  for await (const c of stream) {
    const chunk = c as Buffer;
    size += chunk.length;
    crc = crc32(chunk, crc);
    onBytes?.(chunk.length);
  }
  return { size, crc: crc >>> 0 };
}

export function fileDigest(path: string, onBytes?: (n: number) => void): Promise<{ size: number; crc: number }> {
  return streamDigest(createReadStream(path), onBytes);
}

/**
 * Inflate the whole entry and check it against what the central directory promises. Returns the
 * digest it actually read, so a caller can also compare it with the source file.
 */
export async function verifyZipEntry(
  zipPath: string,
  onBytes?: (n: number) => void,
): Promise<{ entry: ZipEntry; size: number; crc: number }> {
  const entry = logEntry(zipPath);
  const got = await streamDigest(openZipEntry(zipPath, entry), onBytes);
  if (got.size !== entry.size) throw new Error(`archive holds ${got.size} bytes, header says ${entry.size}`);
  if (got.crc !== entry.crc >>> 0) throw new Error('archive checksum does not match its header');
  return { entry, ...got };
}

/**
 * Write `src` as the single deflated entry `entryName` of a new zip at `dest`. The data is streamed
 * once: the local header is written with blank sizes, then patched once they are known.
 * Returns the length and CRC-32 of what was read from `src`.
 */
export async function writeZip(
  src: string,
  dest: string,
  entryName: string,
  mtimeMs: number,
  onBytes?: (n: number) => void,
): Promise<{ size: number; crc: number; compressedSize: number }> {
  const name = Buffer.from(entryName, 'utf8');
  const headerLen = 30 + name.length;
  let size = 0;
  let crc = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      crc = crc32(chunk, crc);
      onBytes?.(chunk.length);
      cb(null, chunk);
    },
  });
  const out = createWriteStream(dest, { flags: 'w', start: headerLen });
  await pipeline(createReadStream(src), tap, createDeflateRaw({ level: 6 }), out);
  const compressedSize = out.bytesWritten;
  crc >>>= 0;
  if (size >= MAX32 || compressedSize >= MAX32) throw new Error('log too large for a zip without zip64');

  const { time, date } = dosDateTime(mtimeMs);
  const flags = /[^\x20-\x7e]/.test(entryName) ? 0x0800 : 0; // bit 11: the name is UTF-8

  const local = Buffer.alloc(headerLen);
  local.writeUInt32LE(LOCAL_SIG, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressedSize, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  name.copy(local, 30);

  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(CENTRAL_SIG, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(flags, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressedSize, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0x20, 38); // external attributes: FILE_ATTRIBUTE_ARCHIVE
  central.writeUInt32LE(0, 42);
  name.copy(central, 46);

  const cdOffset = headerLen + compressedSize;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  const fd = openSync(dest, 'r+');
  try {
    writeSync(fd, local, 0, local.length, 0);
    writeSync(fd, central, 0, central.length, cdOffset);
    writeSync(fd, eocd, 0, eocd.length, cdOffset + central.length);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return { size, crc, compressedSize };
}
