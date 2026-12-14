import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { activity } from './tool-view.ts';
import { mountChrome } from './chrome.ts';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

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

export function footerLine(width: number, model: string, percent: number | null, accent = (s: string) => s, expandKey = '') {
  const known = percent !== null && Number.isFinite(percent) && percent >= 0;
  const level = known ? `${Math.round(percent)}%` : '?';
  const size = Math.max(12, Math.min(40, Math.floor(width / 4)));
  const filled = known ? Math.min(size, Math.round(percent * size / 100)) : 0;
  const bar = known && width >= 55 ? accent('━'.repeat(filled)) + '─'.repeat(size - filled) + ' ' : '';
  const usage = width >= 24 ? `context ${bar}${level}` : level;
  const room = width - visibleWidth(usage);
  if (room < 3) return truncateToWidth(usage, width);
  const hint = expandKey ? `   ${expandKey} details` : '';
  const left = truncateToWidth(visibleWidth(model + hint) + 4 <= room ? model + hint : model, room - 2);
  return left + ' '.repeat(room - visibleWidth(left)) + usage;
}

function mount(ctx: ExtensionContext) {
  ctx.ui.setWorkingIndicator({ frames: ['├─ ·', '├─ •', '├─ ●', '├─ •'] });
  const expandKey = mountChrome(ctx);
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
        const lines = [theme.fg('muted', footerLine(width, label, usage, (s) => theme.fg('accent', s), expandKey()))];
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
  const group = activity();
  pi.on('tool_execution_end', (event) => {
    if (event.isError || event.toolName !== 'bash') group.break();
  });
  let start: number | undefined;
  let outcome: 'error' | 'aborted' | 'length' | undefined;
  pi.registerMarkdownTransformer((text, { messageType }) => {
    // Never prefix block syntax (lists, headings, fences, tables, quotes or indentation).
    if (!state.active || !/^[\p{L}\p{N}]/u.test(text) || /^[^\n]*\||^\d+[.)]\s|^[^\n]+\n[=-]+(?:\n|$)/.test(text)) return text;
    return (messageType === 'user' ? '› ' : '├─ ') + text;
  }, { messageTypes: ['user', 'assistant'] });
  pi.on('agent_start', () => {
    if (!state.active) return;
    start ??= performance.now();
  });
  pi.on('message_end', ({ message }) => {
    if (start === undefined) return;
    if (message.role === 'user') group.break();
    if (message.role !== 'assistant') return;
    if (message.content.some((part) =>
      (part.type === 'text' && part.text.trim()) ||
      (part.type === 'thinking' && part.thinking.trim()))) group.break();
    const reason = message.stopReason;
    outcome = reason === 'error' || reason === 'aborted' || reason === 'length' ? reason : undefined;
  });
  pi.on('agent_settled', (event, ctx) => {
    if (start === undefined) return;
    group.break();
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    start = undefined;
    const label = event.aborted || outcome === 'aborted' ? '■ Interrupted after'
      : outcome === 'length' ? '■ Reply cut short after'
      : outcome === 'error' ? '✗ Failed after' : '✓ Worked for';
    outcome = undefined;
    ctx.ui.notify(`╰─ ${label} ${seconds}s`, 'info');
  });
  return {
    start(ctx: ExtensionContext) {
      start = undefined;
      outcome = undefined;
      state = presentation(pi, ctx);
      if (state.active) mount(ctx);
      group.break();
      return state.active ? group : undefined;
    },
    get label() { return state.label; },
  };
}
