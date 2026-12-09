/**
 * SavedVariables as JSON, for the query language and the data explorer.
 *
 * The Lua reader keeps tables as ordered `[key, value]` entries because Lua tables are both arrays
 * and maps. Queries want ordinary JSON, so this decides once, per table:
 *
 *   - keys exactly the integers 1..n (in any order)  → an array; Lua index 1 is JSON index 0
 *   - anything else (string keys, holes, mixed)      → an object with string keys
 *
 * Every key becomes an own, enumerable, read-only property, defined rather than assigned: a key an
 * addon happened to call `__proto__` or `constructor` is data, never a change to a prototype. The
 * result is frozen all the way down, so nothing downstream can mutate a cached document.
 */
import { isTable, type LuaTable, type LuaValue } from './lua';

export type JsonValue = string | number | boolean | JsonValue[] | { [key: string]: JsonValue };

/** Would this table become a JSON array? (keys exactly 1..n) */
export function isLuaArray(t: LuaTable): boolean {
  const n = t.entries.length;
  if (n === 0) return false;
  const seen = new Uint8Array(n + 1);
  for (const [k] of t.entries) {
    if (typeof k !== 'number' || !Number.isInteger(k) || k < 1 || k > n || seen[k]) return false;
    seen[k] = 1;
  }
  return true;
}

export function luaToJson(value: LuaValue): JsonValue {
  if (!isTable(value)) return value;
  if (isLuaArray(value)) {
    const out: JsonValue[] = new Array(value.entries.length);
    for (const [k, v] of value.entries) out[(k as number) - 1] = luaToJson(v);
    return Object.freeze(out) as JsonValue[];
  }
  const out: { [key: string]: JsonValue } = {};
  for (const [k, v] of value.entries) {
    Object.defineProperty(out, String(k), { value: luaToJson(v), enumerable: true, writable: false, configurable: false });
  }
  return Object.freeze(out);
}

/** A name JSONata accepts without quoting. Anything else is written in backticks. */
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Words JSONata reads as operators or literals, so a field with that name must be quoted. */
const RESERVED = new Set(['and', 'or', 'in', 'true', 'false', 'null', 'function']);

export function jsonataField(name: string): string {
  return PLAIN_NAME.test(name) && !RESERVED.has(name) ? name : `\`${name.replaceAll('`', '\\`')}\``;
}

/**
 * The query path for a Lua path, given the parsed global it starts from. A step into a table that
 * becomes an array is written as an index (`equip[0]` for Lua's `equip[1]`); every other step is a
 * field. `*` (a folded row in the explorer) stays a wildcard.
 */
export function queryPath(globalName: string, root: LuaValue | undefined, segments: string[]): string {
  let out = jsonataField(globalName);
  let cur: LuaValue | undefined = root;
  for (const seg of segments) {
    if (seg === '*') {
      out += '.*';
      cur = isTable(cur) ? cur.entries[0]?.[1] : undefined;
      continue;
    }
    if (isTable(cur) && isLuaArray(cur) && /^\d+$/.test(seg)) {
      out += `[${Number(seg) - 1}]`;
    } else {
      out += `.${jsonataField(seg)}`;
    }
    cur = isTable(cur) ? cur.entries.find(([k]) => String(k) === seg)?.[1] : undefined;
  }
  return out;
}
