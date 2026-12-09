/**
 * The CHANGELOG.md section for one version, used as the opening of a stable release's notes.
 * Sections start with `## [x.y.z]` or `## x.y.z`; the section runs to the next `## ` heading.
 *
 * @param {string} text the whole changelog
 * @param {string} version e.g. "1.0.0"
 * @returns {string} the section body, trimmed, or "" when there is none
 */
export function changelogSection(text, version) {
  const lines = text.split(/\r?\n/);
  const esc = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const head = new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`);
  const start = lines.findIndex((l) => head.test(l));
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}
