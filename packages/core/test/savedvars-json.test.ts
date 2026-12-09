import { describe, expect, it } from 'vitest';
import { parseSavedVariables } from '../src/savedvars/lua';
import { isLuaArray, jsonataField, luaToJson, queryPath } from '../src/savedvars/json';

const parse = (src: string) => parseSavedVariables(src).globals[0]!.value;

describe('luaToJson', () => {
  it('turns 1..n tables into arrays, shifting Lua index 1 to 0', () => {
    expect(luaToJson(parse('X = { "a", "b", "c" }'))).toEqual(['a', 'b', 'c']);
    expect(luaToJson(parse('X = { [2] = "b", [1] = "a" }'))).toEqual(['a', 'b']);
  });

  it('keeps holes and mixed keys as objects with string keys', () => {
    expect(luaToJson(parse('X = { [1] = "a", [2] = "b", [4] = "d" }'))).toEqual({ 1: 'a', 2: 'b', 4: 'd' });
    expect(luaToJson(parse('X = { "a", name = "n" }'))).toEqual({ 1: 'a', name: 'n' });
    expect(luaToJson(parse('X = {}'))).toEqual({});
  });

  it('nests, and leaves numeric strings alone', () => {
    const json = luaToJson(parse('X = { ["forever"] = { ["Aldric"] = { ["level"] = "60", ["money"] = 15 } } }'));
    expect(json).toEqual({ forever: { Aldric: { level: '60', money: 15 } } });
  });

  it('treats __proto__ and constructor as plain data', () => {
    const json = luaToJson(parse('X = { ["__proto__"] = { ["polluted"] = true }, ["constructor"] = 1 }')) as Record<string, unknown>;
    expect(Object.keys(json)).toEqual(['__proto__', 'constructor']);
    expect(Object.getOwnPropertyDescriptor(json, '__proto__')?.value).toEqual({ polluted: true });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(json)).toBe(Object.prototype);
  });

  it('freezes the result', () => {
    const json = luaToJson(parse('X = { a = { b = 1 }, list = { 1, 2 } }')) as { a: { b: number }; list: number[] };
    expect(Object.isFrozen(json)).toBe(true);
    expect(Object.isFrozen(json.a)).toBe(true);
    expect(Object.isFrozen(json.list)).toBe(true);
  });

  it('converts a large table quickly', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => `{ id = ${i}, name = "n${i}" }`).join(',');
    const value = parse(`X = { ${rows} }`);
    const t0 = performance.now();
    const json = luaToJson(value) as unknown[];
    expect(json).toHaveLength(10_000);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

describe('query paths', () => {
  it('quotes names JSONata cannot read bare', () => {
    expect(jsonataField('money')).toBe('money');
    expect(jsonataField('Dead Sadfatkid')).toBe('`Dead Sadfatkid`');
    expect(jsonataField('15')).toBe('`15`');
    expect(jsonataField('and')).toBe('`and`');
  });

  it('writes array steps as zero-based indexes and wildcards as *', () => {
    const root = parse('BrotherBags = { forever = { ["Al Dric"] = { equip = { "a", "b" }, money = 1 } } }');
    expect(isLuaArray({ t: 'table', entries: [[1, 'a']] })).toBe(true);
    expect(queryPath('BrotherBags', root, ['forever', 'Al Dric', 'equip', '2'])).toBe('BrotherBags.forever.`Al Dric`.equip[1]');
    expect(queryPath('BrotherBags', root, ['forever', '*', 'money'])).toBe('BrotherBags.forever.*.money');
  });
});
