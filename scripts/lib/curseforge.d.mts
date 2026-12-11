export const FOREVER_VERSION_TYPE: number;
export function tocFields(text: string): Record<string, string>;
export function interfaces(text: string): number[];
export function gameVersionName(iface: number): string;
export function pickGameVersions(
  list: { id: number; name: string; gameVersionTypeID: number }[],
  names: string[],
): { ids: number[]; missing: string[] };
export function releaseType(version: string): 'alpha' | 'beta' | 'release';
