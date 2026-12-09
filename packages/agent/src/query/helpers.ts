/**
 * The PortalStone functions a query can call, beside JSONata's own library. All pure: they see only
 * their arguments, so registering them gives a query no new reach.
 */
import { normalizedCharacter } from '../characters';

export interface HelperDoc {
  name: string;
  signature: string;
  example: string;
  what: string;
}

export const HELPER_DOCS: HelperDoc[] = [
  { name: '$entries', signature: '$entries(object)', example: '$entries(BrotherBags.forever)', what: 'each key and value as {key, value}, so you can filter by value and keep the name' },
  { name: '$gold', signature: '$gold(copper)', example: '$gold(15207900) = 1520.79', what: 'copper to gold' },
  { name: '$hours', signature: '$hours(seconds)', example: '$hours(5400) = 1.5', what: 'seconds to hours' },
  { name: '$pct', signature: '$pct(part, whole)', example: '$pct(3, 12) = 25', what: 'a percentage; nothing when whole is 0' },
  { name: '$lua', signature: '$lua(list, n)', example: '$lua(equip, 1) = equip[0]', what: "an item by Lua's 1-based index" },
  { name: '$num', signature: '$num(value)', example: '$num("31") = 31', what: 'a number written as text, as a number' },
  { name: '$median', signature: '$median(numbers)', example: '$median([3, 9, 4]) = 4', what: 'the middle value of a list of numbers' },
  { name: '$percentile', signature: '$percentile(numbers, p)', example: '$percentile([1,2,3,4], 75) = 3', what: 'the value p percent of the list is at or under (nearest rank)' },
  { name: '$between', signature: '$between(x, low, high)', example: '$between(22, 0, 30) = true', what: 'true when x is from low to high, both included' },
];

/** Lua writes numbers as text sometimes ("31"); the same rule tracking uses. */
export function num(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function makeHelpers(hidden: Set<string>) {
  const visible = (key: string): boolean => !hidden.has(normalizedCharacter(key));
  return {
    entries(obj: unknown): { key: string; value: unknown }[] | undefined {
      if (obj === null || typeof obj !== 'object') return undefined;
      if (Array.isArray(obj)) return obj.map((value, i) => ({ key: String(i), value }));
      return Object.keys(obj)
        .filter(visible)
        .map((key) => ({ key, value: (obj as Record<string, unknown>)[key] }));
    },
    gold(copper: unknown): number | undefined {
      const n = num(copper);
      return n === undefined ? undefined : n / 10000;
    },
    hours(seconds: unknown): number | undefined {
      const n = num(seconds);
      return n === undefined ? undefined : n / 3600;
    },
    pct(part: unknown, whole: unknown): number | undefined {
      const p = num(part);
      const w = num(whole);
      return p === undefined || w === undefined || w === 0 ? undefined : (100 * p) / w;
    },
    lua(list: unknown, n: unknown): unknown {
      const i = num(n);
      return Array.isArray(list) && i !== undefined ? list[i - 1] : undefined;
    },
    num,
    median,
    percentile,
    between,
  };
}

function numbers(list: unknown): number[] {
  const arr = Array.isArray(list) ? list : list === undefined ? [] : [list];
  return arr.map(num).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
}

/** The middle value; the mean of the two middle values for an even count. */
export function median(list: unknown): number | undefined {
  const xs = numbers(list);
  if (xs.length === 0) return undefined;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1]! + xs[mid]!) / 2;
}

/** Nearest-rank percentile: the smallest value with at least p% of the list at or under it. */
export function percentile(list: unknown, p: unknown): number | undefined {
  const xs = numbers(list);
  const q = num(p);
  if (xs.length === 0 || q === undefined) return undefined;
  const rank = Math.min(xs.length, Math.max(1, Math.ceil((Math.min(100, Math.max(0, q)) / 100) * xs.length)));
  return xs[rank - 1];
}

export function between(x: unknown, lo: unknown, hi: unknown): boolean | undefined {
  const v = num(x);
  const a = num(lo);
  const b = num(hi);
  if (v === undefined || a === undefined || b === undefined) return undefined;
  return v >= a && v <= b;
}
