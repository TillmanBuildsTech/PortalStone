/** The Query tab of the advanced view. Filled in by the query engine milestone. */
import { readAddon } from '../../addons';
import { page } from '../shell';
import type { Ctx } from '../context';
import { advancedHead, resolveCopy } from './addonData';

export function renderQuery(ctx: Ctx, url: URL): string | null {
  const hit = resolveCopy(ctx, url);
  if (!hit) return null;
  const read = readAddon(hit.file);
  return page(`${hit.file.file} · query`, `${advancedHead(hit.file, hit.copies, read, 'query')}<p>Queries are coming in the next update.</p>`, {
    active: 'addons',
    ctx,
    styles: ['/assets/addons.css'],
  });
}
