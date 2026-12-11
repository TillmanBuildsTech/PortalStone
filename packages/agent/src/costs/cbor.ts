/**
 * Just enough CBOR (RFC 8949) to read what Auctionator stores: unsigned and negative integers,
 * byte and text strings, arrays, maps, floats, and the simple values. Auctionator packs each
 * realm's price table this way and writes the bytes as a Lua string.
 *
 * Byte strings come back as Uint8Array; map keys are turned into strings (byte-string keys are
 * Latin-1, which is how Auctionator's single-letter field names and item keys read).
 */
export type Cbor = number | string | boolean | null | undefined | Uint8Array | Cbor[] | Map<string | number, Cbor>;

export class CborError extends Error {}

export function decodeCbor(bytes: Uint8Array): Cbor {
  const r = new Reader(bytes);
  const value = r.item(0);
  if (r.pos !== bytes.length) throw new CborError(`trailing bytes after the value (${bytes.length - r.pos})`);
  return value;
}

const MAX_DEPTH = 64;
const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');

class Reader {
  pos = 0;
  private view: DataView;
  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(n: number): void {
    if (this.pos + n > this.bytes.length) throw new CborError('truncated');
  }

  private arg(info: number): number {
    if (info < 24) return info;
    if (info === 24) {
      this.need(1);
      return this.bytes[this.pos++]!;
    }
    if (info === 25) {
      this.need(2);
      const v = this.view.getUint16(this.pos);
      this.pos += 2;
      return v;
    }
    if (info === 26) {
      this.need(4);
      const v = this.view.getUint32(this.pos);
      this.pos += 4;
      return v;
    }
    if (info === 27) {
      this.need(8);
      const v = this.view.getBigUint64(this.pos);
      this.pos += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new CborError('integer too large');
      return Number(v);
    }
    throw new CborError(`unsupported length encoding ${info}`);
  }

  item(depth: number): Cbor {
    if (depth > MAX_DEPTH) throw new CborError('nested too deeply');
    this.need(1);
    const head = this.bytes[this.pos++]!;
    const major = head >> 5;
    const info = head & 31;
    switch (major) {
      case 0:
        return this.arg(info);
      case 1:
        return -1 - this.arg(info);
      case 2:
      case 3: {
        const n = this.arg(info);
        this.need(n);
        const slice = this.bytes.subarray(this.pos, this.pos + n);
        this.pos += n;
        return major === 2 ? slice : utf8.decode(slice);
      }
      case 4: {
        const n = this.arg(info);
        const out: Cbor[] = [];
        for (let i = 0; i < n; i++) out.push(this.item(depth + 1));
        return out;
      }
      case 5: {
        const n = this.arg(info);
        const out = new Map<string | number, Cbor>();
        for (let i = 0; i < n; i++) {
          const k = this.item(depth + 1);
          const v = this.item(depth + 1);
          out.set(typeof k === 'number' ? k : k instanceof Uint8Array ? latin1.decode(k) : String(k), v);
        }
        return out;
      }
      case 6:
        // A tag: ignore it and read what it tags.
        this.arg(info);
        return this.item(depth + 1);
      default: {
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return undefined;
        if (info === 25) {
          this.need(2);
          const v = halfFloat(this.view.getUint16(this.pos));
          this.pos += 2;
          return v;
        }
        if (info === 26) {
          this.need(4);
          const v = this.view.getFloat32(this.pos);
          this.pos += 4;
          return v;
        }
        if (info === 27) {
          this.need(8);
          const v = this.view.getFloat64(this.pos);
          this.pos += 8;
          return v;
        }
        throw new CborError(`unsupported simple value ${info}`);
      }
    }
  }
}

function halfFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * 2 ** -14 * (frac / 1024);
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * 2 ** (exp - 15) * (1 + frac / 1024);
}

/** A tiny encoder, for tests that need a real Auctionator-shaped blob. */
export function encodeCbor(value: Cbor): Uint8Array {
  const out: number[] = [];
  const head = (major: number, n: number): void => {
    if (n < 24) out.push((major << 5) | n);
    else if (n < 0x100) out.push((major << 5) | 24, n);
    else if (n < 0x10000) out.push((major << 5) | 25, n >> 8, n & 0xff);
    else out.push((major << 5) | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff);
  };
  const put = (v: Cbor): void => {
    if (typeof v === 'number') {
      if (Number.isInteger(v)) v >= 0 ? head(0, v) : head(1, -1 - v);
      else {
        const b = new DataView(new ArrayBuffer(8));
        b.setFloat64(0, v);
        out.push(0xfb, ...new Uint8Array(b.buffer));
      }
    } else if (typeof v === 'string') {
      // Keys as byte strings, the way Auctionator writes them.
      const bytes = new TextEncoder().encode(v);
      head(2, bytes.length);
      out.push(...bytes);
    } else if (v instanceof Uint8Array) {
      head(2, v.length);
      out.push(...v);
    } else if (Array.isArray(v)) {
      head(4, v.length);
      v.forEach(put);
    } else if (v instanceof Map) {
      head(5, v.size);
      for (const [k, x] of v) {
        put(typeof k === 'number' ? k : String(k));
        put(x);
      }
    } else if (v === true) out.push(0xf5);
    else if (v === false) out.push(0xf4);
    else out.push(0xf6);
  };
  put(value);
  return Uint8Array.from(out);
}
