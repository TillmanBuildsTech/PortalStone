/**
 * Scorecard routes. server.ts hands every `/scorecard*` and `/api/scorecard*` request here; the
 * same-origin check has already run there, so every POST here comes from these pages.
 */
import type { IncomingMessage } from 'node:http';
import type { Ctx } from '../ui/context';
import { queryPool } from '../query/pool';
import { renderDeleteConfirm, renderRoster, renderScorecard, renderScorecardEdit, renderScorecards, previewHtml, type EditState } from '../ui/pages/scorecards';
import { deleteScorecard, gradedCount, results, saveScorecard, scorecard, scorecards, type Draft } from './db';
import { compileErrors, draftCard, gradeCard, isGrading, previewCard, suggestThresholds, tierRows } from './evaluate';
import { applyAction, cleaned, draftFromForm, parseAction } from './form';
import { validate } from './model';
import { template } from './templates';

export type Reply = { status?: number; body: string; type?: string } | { redirect: string } | null;

const JSON_TYPE = 'application/json; charset=utf-8';

export function blankDraft(): Draft {
  return {
    name: '',
    scope: 'run',
    subjects: 'self:*',
    grain: 'run',
    zones: [],
    inputs: {},
    template: null,
    tiers: [
      { position: 0, name: 'Gold', color: 'gold', role: null, match: 'all', checks: [{ expr: 'dpsActive >= 450' }, { expr: 'deaths = 0' }] },
      { position: 1, name: 'Silver', color: 'silver', role: null, match: 'all', checks: [{ expr: 'dpsActive >= 380' }] },
      { position: 2, name: 'Bronze', color: 'bronze', role: null, match: 'all', checks: [{ expr: 'dpsActive >= 300' }] },
    ],
  };
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 256 * 1024) break;
    chunks.push(chunk as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function idOf(raw: string | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Every problem that stops a save: the rules, then checks that do not compile. */
export async function saveProblems(d: Draft): Promise<string[]> {
  const errors = validate(d);
  const rows = d.tiers.flatMap((t) => tierRows(t).map((expr) => ({ t, expr })));
  const bad = await compileErrors(
    queryPool(),
    rows.map((r) => r.expr),
  );
  for (const [i, message] of bad) errors.push(`${rows[i]!.t.name}: "${rows[i]!.expr}" does not run: ${message}`);
  return errors;
}

export async function handleScorecards(ctx: Ctx, req: IncomingMessage, url: URL): Promise<Reply> {
  const { store, installs } = ctx;
  const path = url.pathname;
  const post = (req.method ?? 'GET').toUpperCase() === 'POST';

  if (path === '/scorecards') return { body: renderScorecards(ctx, { scope: url.searchParams.get('scope') }) };

  if (path === '/scorecard') {
    const card = scorecard(store, idOf(url.searchParams.get('id')) ?? 0);
    if (!card) return null;
    const subject = url.searchParams.get('subject');
    if (card.subjects === 'members' && !subject) return { body: renderRoster(ctx, card, { role: url.searchParams.get('role') }) };
    return {
      body: renderScorecard(ctx, card, { subject, range: url.searchParams.get('range'), overlay: url.searchParams.get('overlay') }),
    };
  }

  if (path === '/scorecard/new') {
    const t = template(store, installs, url.searchParams.get('template'));
    return { body: renderScorecardEdit(ctx, { id: null, draft: t ? structuredClone(t.draft) : blankDraft() }) };
  }

  if (path === '/scorecard/edit') {
    const card = scorecard(store, idOf(url.searchParams.get('id')) ?? 0);
    if (!card) return null;
    return { body: renderScorecardEdit(ctx, { id: card.id, draft: card }) };
  }

  if (path === '/scorecard/delete') {
    if (!post) {
      const card = scorecard(store, idOf(url.searchParams.get('id')) ?? 0);
      return card ? { body: renderDeleteConfirm(ctx, card) } : null;
    }
    const form = await readForm(req);
    const id = idOf(form.get('id'));
    if (id) deleteScorecard(store, id);
    return { redirect: '/scorecards' };
  }

  if (path === '/scorecard/save') {
    if (!post) return { redirect: '/scorecards' };
    const form = await readForm(req);
    const id = idOf(form.get('id'));
    if (id && !scorecard(store, id)) return null;
    let draft = draftFromForm(form);
    const action = parseAction(form.get('action'));
    const state: EditState = { id, draft };
    switch (action.kind) {
      case 'save': {
        const clean = cleaned(draft);
        const errors = await saveProblems(clean);
        if (errors.length) return { status: 400, body: renderScorecardEdit(ctx, { ...state, errors }) };
        const saved = saveScorecard(store, clean, id);
        const card = scorecard(store, saved)!;
        // Grade the whole history in the background; the page shows "re-grading" until it is done.
        void gradeCard(store, installs, card, queryPool(), { full: true }).catch((err: Error) => console.warn(`scorecard ${saved}: ${err.message}`));
        return { redirect: `/scorecard?id=${saved}` };
      }
      case 'preview': {
        const clean = cleaned(draft);
        state.preview = await previewCard(store, installs, draftCard(clean), queryPool());
        break;
      }
      case 'suggest': {
        const clean = cleaned(draft);
        const s = suggestThresholds(store, installs, draftCard(clean));
        draft = { ...clean, tiers: s.card.tiers };
        state.draft = draft;
        state.suggestions = s.changes;
        if (s.changes.length === 0)
          state.notice = s.occasions < 3 ? 'Not enough history to suggest from yet: it needs at least three graded occasions.' : 'Your thresholds already match your history; nothing to change.';
        break;
      }
      case 'refresh':
        break;
      default:
        state.draft = applyAction(draft, action);
    }
    return { body: renderScorecardEdit(ctx, state) };
  }

  /* JSON */

  if (path === '/api/scorecards') {
    const body = scorecards(store).map((c) => {
      const latest = results(store, c, { limit: 1 })[0] ?? null;
      return { ...c, grading: isGrading(c.id), graded: gradedCount(store, c), latest };
    });
    return { body: JSON.stringify(body), type: JSON_TYPE };
  }

  const m = /^\/api\/scorecards\/(\d+)\/(results|status)$/.exec(path);
  if (m) {
    const card = scorecard(store, Number(m[1]));
    if (!card) return { status: 404, body: JSON.stringify({ ok: false, error: 'no such scorecard' }), type: JSON_TYPE };
    if (m[2] === 'status') return { body: JSON.stringify({ ok: true, grading: isGrading(card.id), graded: gradedCount(store, card) }), type: JSON_TYPE };
    const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit')) || 200));
    return { body: JSON.stringify(results(store, card, { subject: url.searchParams.get('subject'), limit })), type: JSON_TYPE };
  }

  if (path === '/api/scorecard/preview' || path === '/api/scorecard/suggest') {
    if (!post) return { status: 405, body: JSON.stringify({ ok: false, error: 'POST the editor form.' }), type: JSON_TYPE };
    const form = await readForm(req);
    const clean = cleaned(draftFromForm(form));
    if (path === '/api/scorecard/preview') {
      const preview = await previewCard(store, installs, draftCard(clean), queryPool());
      return { body: JSON.stringify({ ok: true, preview, html: previewHtml(clean, preview) }), type: JSON_TYPE };
    }
    const s = suggestThresholds(store, installs, draftCard(clean));
    return { body: JSON.stringify({ ok: true, changes: s.changes, tiers: s.card.tiers, occasions: s.occasions }), type: JSON_TYPE };
  }

  return null;
}
