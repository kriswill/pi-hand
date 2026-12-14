import { setupPresentation } from './presentation.ts';
import { registerBash } from './bash.ts';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { contextLabel, PREAMBLE, shellOnly } from './profile.ts';

export default function piHand(pi: ExtensionAPI): void {
  pi.registerFlag('hand', {
    type: 'boolean',
    default: false,
    description: 'Use pi-hand: minimal default preamble and only already-enabled Bash',
  });
  const ui = setupPresentation(pi);
  const enabled = () => pi.getFlag('hand') === true;

  pi.on('session_start', (_event, ctx) => {
    const compact = ui.start(ctx);
    if (!enabled()) return;
    const tools = shellOnly(pi.getActiveTools());
    const bash = tools.length && pi.getAllTools().find((tool) => tool.name === 'bash');
    if (bash && bash.sourceInfo.source === 'builtin') registerBash(pi, ctx.cwd, compact);
    pi.setActiveTools(tools);
    if (ctx.hasUI)
      ctx.ui.setStatus('pi-hand', tools.length ? 'pi-hand · bash' : 'pi-hand · no tools');
  });

  pi.on('before_agent_start', (event) => {
    if (!enabled()) return;
    const options = event.systemPromptOptions;
    options.selectedTools = shellOnly(options.selectedTools);
    if (options.forceSystemPrompt === undefined && options.customPrompt === undefined) {
      options.customPrompt = PREAMBLE;
    }
  });

  pi.registerCommand('hand', {
    description: 'Show pi-hand mode, active Pi tools and context usage (no model call)',
    handler: async (_args, ctx) => {
      const tools = pi.getActiveTools().join(', ') || 'none';
      ctx.ui.notify(
        `pi-hand ${enabled() ? 'on' : 'off'} · tools: ${tools} · ${contextLabel(ctx.getContextUsage())} · ${ui.label}`,
        'info',
      );
    },
  });
}
