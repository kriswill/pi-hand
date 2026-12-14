import { hasCandidate, pressureGate } from './context/strategy.ts';
import type { ContextEvent, ContextUsage, ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';

// Only decorate a fresh, single-text result from our own Bash implementation.
// The original message and every earlier message stay intact, including on retries.
export function withFeedback(messages: ContextEvent['messages'], id: string | undefined,
  usage: () => ContextUsage | undefined, guidance?: (tokens: number, window: number) => string) {
  const last = messages.at(-1);
  if (!id || last?.role !== 'toolResult' || last.toolCallId !== id || last.toolName !== 'bash' ||
      last.content.length !== 1) return;
  const block = last.content[0];
  if (block?.type !== 'text') return;
  const current = usage();
  if (!current || current.tokens == null || !Number.isSafeInteger(current.tokens) || current.tokens < 0 ||
      !Number.isSafeInteger(current.contextWindow) || current.contextWindow <= 0) return;
  const extra = guidance?.(current.tokens, current.contextWindow);
  const note = `\n\n[pi-hand: context ~${current.tokens}/${current.contextWindow} tokens${extra ? '; ' + extra : ''}]`;
  const updated = { ...last, content: [{ ...block, text: block.text + note }] };
  return { messages: [...messages.slice(0, -1), updated] };
}

export function setupFeedback(pi: ExtensionAPI, enabled: () => boolean, pressure: (ctx: ExtensionContext) => boolean = () => false) {
  pi.registerFlag('hand-feedback', { type: 'boolean', default: false,
    description: 'With --hand, show estimated context use to the model after Bash' });
  const active = () => enabled() && pi.getFlag('hand-feedback') === true;
  let gate = pressureGate();
  let latest: { id: string; guidance?: string } | undefined;
  const clear = () => { latest = undefined; };
  pi.on('session_start', () => { clear(); gate = pressureGate(); });
  pi.on('session_tree', clear);
  pi.on('session_compact', clear);
  pi.on('agent_settled', clear);
  // Pi can reject the next batch before execute() runs, even for a reused ID.
  // Retain the prior completion for provider retries without a new tool batch.
  pi.on('message_end', ({ message }) => {
    if (latest && message.role === 'assistant' && message.content.some(p => p.type === 'toolCall')) clear();
  });
  pi.on('context', ({ messages }, ctx) => {
    const result = latest;
    if (!result || !active()) return;
    return withFeedback(messages, result.id, () => ctx.getContextUsage(), (tokens, window) => {
      if (!pressure(ctx) || !ctx.isProjectTrusted()) return '';
      // Provider retries see the same suggestion without consuming a second slot.
      return result.guidance ??= gate(tokens, window, () => hasCandidate(ctx));
    });
  });
  return { active, completed: (id: string) => { if (active()) latest = { id }; } };
}
