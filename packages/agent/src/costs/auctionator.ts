/**
 * Auction prices from Auctionator's saved file, when the player runs it.
 *
 * Auctionator keeps one price table per auction house in `AUCTIONATOR_PRICE_DATABASE`, keyed
 * `"<realm> <faction>"`. Since its database version 8 each house's table is CBOR, written as one or
 * more Lua strings under `{ serialized = true, ... }`. Decoded, it maps an item key to:
 *
 *   m  the lowest buyout at the last scan that saw the item, in copper (per item)
 *   h  { [day] = lowest buyout that day }
 *   a  { [day] = how many were up that day }
 *   l  unused here
 *
 * `day` counts days since 2020-01-01. Plain item ids (`"13444"`) are what consumables use; gear
 * with a random suffix or level is keyed `gr:<id>:<n>` and pets `p:...`, which are left out.
 *
 * The strings hold raw bytes, so this reads the file as bytes and walks only the one global it
 * needs instead of handing 800 KB of binary to the general SavedVariables parser (which reads text).
 * Nothing here is required: no Auctionator file is a normal state, and prices then come from what
 * the player paid.
 */
import { readFileSync, statSync } from 'node:fs';
import { listAddons, type AddonFile } from '../addons';
import type { InstallInfo } from '../discover';
import { CborError, decodeCbor, type Cbor } from './cbor';

export const AUCTIONATOR_FILE = 'Auctionator.lua';
const GLOBAL = 'AUCTIONATOR_PRICE_DATABASE';
const DAY_ZERO = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;

export interface ItemPrice {
  /** lowest buyout per item at the last scan that saw it, in copper */
  copper: number;
  /** the day of that scan, as epoch ms (midnight UTC), when the file says */
  seenMs: number | null;
  /** lowest buyout per day, oldest first */
  history: { dayMs: number; copper: number }[];
}

export interface PriceHouse {
  /** Auctionator's own key: realm and faction */
  key: string;
  items: Map<number, ItemPrice>;
  /** the most recent scan day of any item in this house */
  lastScanMs: number | null;
}

export interface PriceBook {
  state: 'ok' | 'missing' | 'unreadable';
  reason?: string;
  file: AddonFile | null;
  houses: PriceHouse[];
}

export function dayToMs(day: number): number {
  return DAY_ZERO + day * DAY_MS;
}

const cache = new Map<string, PriceBook>();

/** Every account's Auctionator file, newest first; the newest readable one wins. */
export function readAuctionator(installs: InstallInfo[]): PriceBook {
  const files = listAddons(installs).filter((f) => f.file.toLowerCase() === AUCTIONATOR_FILE.toLowerCase());
  if (files.length === 0) return { state: 'missing', file: null, houses: [] };
  let firstError: PriceBook | null = null;
  for (const file of files) {
    const book = readAuctionatorFile(file);
    if (book.state === 'ok' && book.houses.length > 0) return book;
    firstError ??= book;
  }
  return firstError!;
}

export function readAuctionatorFile(file: AddonFile): PriceBook {
  let bytes: Buffer;
  let key: string;
  try {
    const st = statSync(file.path);
    key = `${file.path}|${st.size}|${st.mtimeMs}`;
    const hit = cache.get(key);
    if (hit) return hit;
    bytes = readFileSync(file.path);
  } catch (err) {
    return { state: 'unreadable', reason: (err as Error).message, file, houses: [] };
  }
  const book = parseAuctionator(bytes, file);
  cache.clear();
  cache.set(key, book);
  return book;
}

/** The parse, apart from the file system, for tests. */
export function parseAuctionator(bytes: Uint8Array, file: AddonFile | null = null): PriceBook {
  const start = indexOf(bytes, enc(`${GLOBAL} =`));
  if (start < 0) return { state: 'unreadable', reason: `no ${GLOBAL} in the file`, file, houses: [] };
  let value: LuaValue;
  try {
    const p = new LuaBytes(bytes, start + GLOBAL.length + 2);
    value = p.value(0);
  } catch (err) {
    return { state: 'unreadable', reason: `could not read ${GLOBAL}: ${(err as Error).message}`, file, houses: [] };
  }
  if (!(value instanceof LuaTableB)) return { state: 'unreadable', reason: `${GLOBAL} is not a table`, file, houses: [] };

  const houses: PriceHouse[] = [];
  const problems: string[] = [];
  for (const [k, v] of value.hash) {
    if (typeof k !== 'string' || k.startsWith('__')) continue;
    try {
      const decoded = houseTable(v);
      if (decoded) houses.push(house(k, decoded));
    } catch (err) {
      problems.push(`${k}: ${err instanceof CborError ? 'packed data unreadable' : (err as Error).message}`);
    }
  }
  if (houses.length === 0 && problems.length > 0) return { state: 'unreadable', reason: problems.join('; '), file, houses };
  houses.sort((a, b) => b.items.size - a.items.size);
  return { state: 'ok', file, houses };
}

/** The decoded item map for one house, whichever way it was written. */
function houseTable(v: LuaValue): Map<string | number, Cbor> | null {
  // Packed: { serialized = true, "<cbor>", "<cbor>" }, each part its own map (or one map split in parts).
  if (v instanceof LuaTableB && v.hash.get('serialized') === true) {
    const parts = v.list.filter((p): p is Uint8Array => p instanceof Uint8Array);
    const merged = new Map<string | number, Cbor>();
    try {
      for (const part of parts) mergeInto(merged, decodeCbor(part));
    } catch {
      // The parts may be one stream cut in pieces rather than maps of their own.
      merged.clear();
      mergeInto(merged, decodeCbor(concat(parts)));
    }
    return merged;
  }
  if (v instanceof Uint8Array) {
    const merged = new Map<string | number, Cbor>();
    mergeInto(merged, decodeCbor(v));
    return merged;
  }
  // Older versions kept a plain Lua table per house.
  if (v instanceof LuaTableB) {
    const out = new Map<string | number, Cbor>();
    for (const [k, item] of v.hash) out.set(k, luaToCbor(item));
    return out;
  }
  return null;
}

function mergeInto(into: Map<string | number, Cbor>, value: Cbor): void {
  if (!(value instanceof Map)) throw new CborError('a part is not a map');
  for (const [k, v] of value) into.set(k, v);
}

function luaToCbor(v: LuaValue): Cbor {
  if (v instanceof LuaTableB) {
    const m = new Map<string | number, Cbor>();
    for (const [k, x] of v.hash) m.set(k, luaToCbor(x));
    v.list.forEach((x, i) => m.set(i + 1, luaToCbor(x)));
    return m;
  }
  if (v instanceof Uint8Array) return new TextDecoder('latin1').decode(v);
  return v as Cbor;
}

function house(key: string, table: Map<string | number, Cbor>): PriceHouse {
  const items = new Map<number, ItemPrice>();
  let last: number | null = null;
  for (const [k, entry] of table) {
    const id = typeof k === 'number' ? k : /^\d+$/.test(k) ? Number(k) : null;
    if (id === null || !(entry instanceof Map)) continue;
    const history: { dayMs: number; copper: number }[] = [];
    const h = entry.get('h');
    if (h instanceof Map) {
      for (const [day, copper] of h) {
        const d = typeof day === 'number' ? day : Number(day);
        if (Number.isFinite(d) && typeof copper === 'number' && copper > 0) history.push({ dayMs: dayToMs(d), copper });
      }
    }
    history.sort((a, b) => a.dayMs - b.dayMs);
    const m = entry.get('m');
    const latest = typeof m === 'number' && m > 0 ? m : history.at(-1)?.copper;
    if (!latest) continue;
    const seenMs = history.at(-1)?.dayMs ?? null;
    if (seenMs !== null && (last === null || seenMs > last)) last = seenMs;
    items.set(id, { copper: latest, seenMs, history });
  }
  return { key, items, lastScanMs: last };
}

/**
 * The house for a character: Auctionator's key is `<realm> <faction>`. An exact match wins, then
 * the faction alone, then the biggest house, since most players price on one.
 */
export function houseFor(book: PriceBook, realm: string | null, faction: string | null): PriceHouse | null {
  if (book.houses.length === 0) return null;
  if (realm && faction) {
    const exact = book.houses.find((h) => h.key === `${realm} ${faction}`);
    if (exact) return exact;
  }
  if (faction) {
    const same = book.houses.find((h) => h.key.endsWith(` ${faction}`));
    if (same) return same;
  }
  return book.houses[0]!;
}

// ------------------------------------------------------------ Lua, as bytes ---

class LuaTableB {
  hash = new Map<string | number, LuaValue>();
  list: LuaValue[] = [];
}
type LuaValue = LuaTableB | Uint8Array | number | boolean | null;

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, a: 7, b: 8, f: 12, v: 11, '\\': 92, '"': 34, "'": 39, '\n': 10 };

/** A reader for the table-literal subset WoW writes, keeping strings as bytes. */
class LuaBytes {
  constructor(
    private b: Uint8Array,
    public pos: number,
  ) {}

  private ws(): void {
    for (;;) {
      const c = this.b[this.pos];
      if (c === 32 || c === 9 || c === 10 || c === 13) this.pos++;
      else if (c === 45 && this.b[this.pos + 1] === 45) {
        while (this.pos < this.b.length && this.b[this.pos] !== 10) this.pos++;
      } else return;
    }
  }

  private peek(): number | undefined {
    this.ws();
    return this.b[this.pos];
  }

  private expect(ch: string): void {
    if (this.peek() !== ch.charCodeAt(0)) throw new Error(`expected "${ch}" at byte ${this.pos}`);
    this.pos++;
  }

  value(depth: number): LuaValue {
    if (depth > 32) throw new Error('nested too deeply');
    const c = this.peek();
    if (c === undefined) throw new Error('unexpected end of file');
    if (c === 123) return this.table(depth); // {
    if (c === 34 || c === 39) return this.string(c);
    if (this.word('true')) return true;
    if (this.word('false')) return false;
    if (this.word('nil')) return null;
    return this.number();
  }

  private word(w: string): boolean {
    for (let i = 0; i < w.length; i++) if (this.b[this.pos + i] !== w.charCodeAt(i)) return false;
    this.pos += w.length;
    return true;
  }

  private number(): number {
    const start = this.pos;
    while (this.pos < this.b.length && /[0-9eE.+\-xXa-fA-F]/.test(String.fromCharCode(this.b[this.pos]!))) this.pos++;
    const text = new TextDecoder('latin1').decode(this.b.subarray(start, this.pos));
    const n = Number(text);
    if (text === '' || !Number.isFinite(n)) throw new Error(`bad value at byte ${start}`);
    return n;
  }

  private string(quote: number): Uint8Array {
    this.pos++;
    const out: number[] = [];
    for (;;) {
      if (this.pos >= this.b.length) throw new Error('unterminated string');
      const c = this.b[this.pos++]!;
      if (c === quote) break;
      if (c !== 92) {
        out.push(c);
        continue;
      }
      const n = this.b[this.pos]!;
      if (n >= 48 && n <= 57) {
        let digits = 0;
        let v = 0;
        while (digits < 3 && this.b[this.pos]! >= 48 && this.b[this.pos]! <= 57) {
          v = v * 10 + (this.b[this.pos]! - 48);
          this.pos++;
          digits++;
        }
        out.push(v & 0xff);
        continue;
      }
      if (n === 120) {
        // \xHH
        const hex = new TextDecoder('latin1').decode(this.b.subarray(this.pos + 1, this.pos + 3));
        out.push(parseInt(hex, 16) & 0xff);
        this.pos += 3;
        continue;
      }
      if (n === 13) {
        // \ then CRLF: one newline
        out.push(10);
        this.pos += this.b[this.pos + 1] === 10 ? 2 : 1;
        continue;
      }
      const ch = String.fromCharCode(n);
      out.push(ESCAPES[ch] ?? n);
      this.pos++;
    }
    return Uint8Array.from(out);
  }

  private table(depth: number): LuaTableB {
    this.expect('{');
    const t = new LuaTableB();
    for (;;) {
      const c = this.peek();
      if (c === 125) {
        this.pos++;
        return t;
      }
      if (c === 91) {
        // [key] = value
        this.pos++;
        const k = this.value(depth + 1);
        this.expect(']');
        this.expect('=');
        const v = this.value(depth + 1);
        const key = k instanceof Uint8Array ? new TextDecoder('utf-8').decode(k) : k;
        if (typeof key === 'string' || typeof key === 'number') {
          if (typeof key === 'number' && Number.isInteger(key) && key >= 1) t.list[key - 1] = v;
          else t.hash.set(key, v);
        }
      } else if (c !== undefined && ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) && !this.isLiteral()) {
        // name = value
        const start = this.pos;
        while (/[A-Za-z0-9_]/.test(String.fromCharCode(this.b[this.pos]!))) this.pos++;
        const name = new TextDecoder('latin1').decode(this.b.subarray(start, this.pos));
        this.expect('=');
        t.hash.set(name, this.value(depth + 1));
      } else {
        t.list.push(this.value(depth + 1));
      }
      const sep = this.peek();
      if (sep === 44 || sep === 59) this.pos++;
    }
  }

  private isLiteral(): boolean {
    for (const w of ['true', 'false', 'nil']) {
      let ok = true;
      for (let i = 0; i < w.length; i++) if (this.b[this.pos + i] !== w.charCodeAt(i)) ok = false;
      const after = this.b[this.pos + w.length];
      if (ok && !(after !== undefined && /[A-Za-z0-9_]/.test(String.fromCharCode(after)))) return true;
    }
    return false;
  }
}
