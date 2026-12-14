import type { ToolDefinition, BashToolDetails } from '@earendil-works/pi-coding-agent';
import { Text, stripTerminalSequences, truncateToWidth } from '@earendil-works/pi-tui';

import type { BashParameters } from './bash.ts';

type Renderers = Pick<ToolDefinition<BashParameters, BashToolDetails | undefined>,
  'renderShell' | 'renderCall' | 'renderResult'>;

/** Applied only to our own Bash definition. Never interpret a command as a file operation. */
export const compactBash = (defaultTimeout: number): Renderers => ({
  renderShell: 'self',
  renderCall(args, theme, ctx) {
    const label = typeof args?.description === 'string' ? args.description : 'Bash';
    const color = ctx.isError ? 'error' : ctx.isPartial ? 'accent' : 'success';
    const icon = ctx.isError ? '✗' : ctx.isPartial ? '…' : '✓';
    const title = stripTerminalSequences(label).replace(/\s+/g, ' ');
    const timer = ctx.durationMs === undefined ? '' : ` · ${(ctx.durationMs / 1000).toFixed(1)}s`;
    const timeout = typeof args?.timeout === 'number' ? args.timeout : defaultTimeout;
    const detail = ctx.expanded
      ? ` · timeout ${timeout}s\n│ $ ${stripTerminalSequences(String(args?.command ?? ''))}` : '';
    const text = theme.fg('dim', '├─ ') + theme.fg(color, icon) + ` ${title}`;
    return new Text(text + theme.fg('dim', timer + detail), ctx.outputPad, 0);
  },
  renderResult(result, options, theme, ctx) {
    if (options.isPartial || (!options.expanded && !ctx.isError)) return new Text('', 0, 0);
    const output = result.content.map((part) => part.type === 'text' ? part.text : '').join('\n');
    const text = stripTerminalSequences(output);
    const body = options.expanded ? text : truncateToWidth(text.trimEnd().split('\n').at(-1) || 'Failed', 160);
    return new Text(theme.fg(ctx.isError ? 'error' : 'toolOutput', `│  ${body}`), ctx.outputPad, 0);
  },
});
