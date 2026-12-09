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
  };
}
