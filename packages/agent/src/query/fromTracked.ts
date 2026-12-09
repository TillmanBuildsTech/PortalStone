/**
 * "Open as query": the JSONata expression that reads what a tracked value reads, so a user can
 * start from something that already works and change it.
 */
import { jsonataField } from '../../../core/src/savedvars/json';
import type { TrackedMetricRow } from '../store';
import { parsePath } from '../tracking';

export function expressionFor(metric: Pick<TrackedMetricRow, 'global_name' | 'path' | 'entity' | 'kind'>): string {
  let path = parsePath(metric.path);
  if (path[0] === metric.global_name) path = path.slice(1);
  let pinned = false;
  const steps = path.map((seg) => {
    if (seg === '*') {
      if (metric.entity && !pinned) {
        pinned = true;
        return jsonataField(metric.entity);
      }
      return '*';
    }
    return jsonataField(seg);
  });
  const expr = [jsonataField(metric.global_name), ...steps].join('.');
  if (metric.kind === 'set') return `$entries(${expr})`;
  return steps.includes('*') ? `$sum(${expr})` : expr;
}
