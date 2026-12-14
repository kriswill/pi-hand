import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Text, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

export function presentation(pi: ExtensionAPI, ctx: ExtensionContext) {
  const requested = pi.getFlag('hand-ui') ?? 'auto';
  const off = (reason: string) => ({ active: false, label: `UI ${requested} → off (${reason})` });
  if (pi.getFlag('hand') !== true) return off('profile disabled');
  if (ctx.mode !== 'tui') return off('not interactive');
  if (requested === 'off') return off('requested');
  if (requested !== 'auto' && requested !== 'on') return off('expected auto, on or off');
  if (requested === 'auto') {
    if (pi.getCommands().some((c) => c.source === 'extension' && c.name === 'open-tui')) {
      return off('pi-open-tui');
    }
    if (ctx.ui.getEditorComponent()) return off('custom editor');
  }
  return { active: true, label: `UI ${requested} → pi-hand` };
}

export function footerLine(width: number, model: string, percent: number | null) {
  const known = percent !== null && Number.isFinite(percent) && percent >= 0;
  const level = known ? `${Math.round(percent)}%` : '?';
  const filled = known ? Math.min(12, Math.round(percent * 0.12)) : 0;
  const bar = known && width >= 55 ? '━'.repeat(filled) + '─'.repeat(12 - filled) + ' ' : '';
  const usage = width >= 24 ? `context ${bar}${level}` : level;
  const room = width - visibleWidth(usage);
  if (room < 3) return truncateToWidth(usage, width);
  const left = truncateToWidth(model, room - 2);
  return left + ' '.repeat(room - visibleWidth(left)) + usage;
}

function mount(ctx: ExtensionContext) {
  ctx.ui.setWorkingIndicator({ frames: ['├─ ·', '├─ •', '├─ ●', '├─ •'] });
  ctx.ui.setHeader((_tui, theme) => new Text(
    theme.fg('accent', '╭─ pi-hand') + theme.fg('dim', '  /hand for status'), 1, 0,
  ));
  ctx.ui.setFooter((_tui, theme, data) => {
    // getContextUsage builds the session projection. Avoid doing it per frame.
    let lastLeaf: string | null | undefined;
    let lastModel: typeof ctx.model;
    let usage: number | null = null;
    return {
      invalidate() { lastLeaf = undefined; },
      render(width) {
        const leaf = ctx.sessionManager.getLeafId();
        const model = ctx.model;
        if (leaf !== lastLeaf || model !== lastModel) {
          usage = ctx.getContextUsage()?.percent ?? null;
          lastLeaf = leaf;
          lastModel = model;
        }
        const label = [model?.name ?? model?.id ?? 'No model', ctx.thinkingLevel].filter(Boolean).join(' · ');
        const lines = [theme.fg('muted', footerLine(width, label, usage))];
        for (const [key, status] of data.getExtensionStatuses()) {
          if (key !== 'pi-hand' && status) lines.push(truncateToWidth(status.replace(/\s+/g, ' '), width));
        }
        return lines;
      },
    };
  });
}

export function setupPresentation(pi: ExtensionAPI) {
  pi.registerFlag('hand-ui', {
    type: 'string', default: 'auto', description: 'Terminal presentation with --hand: auto, on or off',
  });
  let state = { active: false, label: 'UI off (profile disabled)' };
  let start: number | undefined;
  let outcome: 'error' | 'aborted' | 'length' | undefined;
  pi.on('agent_start', (_event, ctx) => {
    if (!state.active) return;
    if (start === undefined) ctx.ui.setWidget('pi-hand:outcome', undefined);
    start ??= performance.now();
  });
  pi.on('message_end', ({ message }) => {
    if (start === undefined || message.role !== 'assistant') return;
    const reason = message.stopReason;
    outcome = reason === 'error' || reason === 'aborted' || reason === 'length' ? reason : undefined;
  });
  pi.on('agent_settled', (event, ctx) => {
    if (start === undefined) return;
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    start = undefined;
    const label = event.aborted || outcome === 'aborted' ? '■ Interrupted after'
      : outcome === 'length' ? '■ Reply cut short after'
      : outcome === 'error' ? '✗ Failed after' : '✓ Worked for';
    outcome = undefined;
    ctx.ui.setWidget('pi-hand:outcome', (_tui, theme) =>
      new Text(theme.fg('muted', `╰─ ${label} ${seconds}s`), 1, 0));
  });
  return {
    start(ctx: ExtensionContext) {
      start = undefined;
      outcome = undefined;
      state = presentation(pi, ctx);
      if (state.active) mount(ctx);
      return state.active;
    },
    get label() { return state.label; },
  };
}
