import { expect, test } from 'bun:test';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { footerLine, presentation, setupPresentation } from '../src/presentation.ts';

function select(mode: ExtensionContext['mode'], ui: string, hand = true, editor = false) {
  const pi = {
    getFlag: (name: string) => name === 'hand' ? hand : ui,
    getCommands: () => [{ source: 'prompt', name: 'open-tui' }],
  } as unknown as ExtensionAPI;
  const ctx = { mode, ui: { getEditorComponent: () => editor || undefined } } as unknown as ExtensionContext;
  return presentation(pi, ctx);
}

test('presentation cannot activate the profile or mount outside an interactive terminal', () => {
  for (const mode of ['rpc', 'json', 'print'] as const) expect(select(mode, 'on').active).toBe(false);
  expect(select('tui', 'on', false).active).toBe(false);
  expect(select('tui', 'invalid').active).toBe(false);
});

test('auto yields to an editor, not to a similarly named prompt', () => {
  expect(select('tui', 'auto').active).toBe(true);
  expect(select('tui', 'auto', true, true).label).toContain('custom editor');
  expect(select('tui', 'on', true, true).active).toBe(true);
  expect(select('tui', 'off').active).toBe(false);
});

test('footer distinguishes zero from unknown, fits narrow widths and preserves wide characters', () => {
  expect(footerLine(60, 'Model', null)).toContain('context ?');
  expect(footerLine(60, 'Model', 0)).toEndWith('0%');
  expect(footerLine(60, 'Model', 50)).toContain('━━━━━━────── 50%');
  for (const width of [1, 2, 9, 24, 40, 55, 80]) {
    expect(visibleWidth(footerLine(width, '🐈猫'.repeat(30), 100))).toBeLessThanOrEqual(width);
  }
});

test('a length stop is incomplete unless recovered before the single settlement', () => {
  for (const recovered of [false, true]) {
    const handlers = new Map<string, (event: object, ctx: ExtensionContext) => void>();
    const pi = {
      registerFlag() {},
      getFlag: (name: string) => name === 'hand' ? true : 'on',
      on: handlers.set.bind(handlers),
    } as unknown as ExtensionAPI;
    const summaries: string[] = [];
    const ctx = {
      mode: 'tui',
      ui: {
        setHeader() {}, setFooter() {}, setWorkingIndicator() {},
        setWidget(_key: string, factory?: (tui: object, theme: object) => { render(w: number): string[] }) {
          const theme = { fg: (_color: string, text: string) => text };
          if (factory) summaries.push(factory({}, theme).render(100).join('').trim());
        },
      },
    } as unknown as ExtensionContext;
    setupPresentation(pi).start(ctx);
    for (const stopReason of recovered ? ['length', 'stop'] : ['length']) {
      handlers.get('agent_start')!({}, ctx);
      handlers.get('message_end')!({ message: { role: 'assistant', stopReason } }, ctx);
      expect(summaries).toHaveLength(0);
    }
    handlers.get('agent_settled')!({ aborted: false }, ctx);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toContain(recovered ? '✓ Worked for' : '■ Reply cut short');
  }
});
