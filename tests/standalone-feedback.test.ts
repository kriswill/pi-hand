import { test, expect } from 'bun:test';
import { initTheme } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { Conversation } from '../tui/view.ts';
initTheme('dark');
const display = (chat: Conversation, width = 80) => {
  const rows = chat.render(width);
  expect(rows.every(line => visibleWidth(line) <= width)).toBe(true);
  return rows.map(stripTerminalSequences).join('\n');
};

test('failed tools lead with validation or status, keep the tail, and expand losslessly', () => {
  const chat = new Conversation(() => {});
  chat.tool('1', 'bash', {command:'printf one'});
  chat.result('1', 'Validation failed for tool "bash":\n  - description: max 160\n\nReceived arguments:\n' + 'a'.repeat(999) + 'END_ARGS',true);
  chat.tool('2', 'bash', {command:'printf two'});
  chat.result('2','start of output\n' + 'long '.repeat(500) + 'last message\n\nExit code: 9 · 0.001s', true);
  const folded = display(chat, 40);
  expect(folded).toMatch(/max 160[\s\S]*printf one[\s\S]*Exit code: 9[\s\S]*last message[\s\S]*printf two/);
  expect(folded).not.toContain('END_ARGS');
  chat.toggle();
  const open = display(chat);
  expect(open).toContain('END_ARGS');
  expect(open).toContain('start of output');
});

test('fold only Pi-shaped skill expansions, with operator arguments visible', () => {
  const chat = new Conversation(() => {});
  const name = '<skill name="plan" location="/tmp/plan/SKILL.md">';
  chat.user(`${name}\nReferences are relative to /tmp/plan.\n\nBODY\n</skill>\n\nmy request`);
  const folded = display(chat);
  expect(folded).toContain('/skill:plan my request');
  expect(folded).not.toContain('BODY');
  chat.toggle();
  expect(display(chat)).toContain('BODY');
  chat.clear();
  chat.user(`${name}\nliteral tag\n</skill>`);
  expect(display(chat)).toContain('literal tag');
});

test('a final Bash status wins over empty output and validation-like shell text', () => {
  for (const text of ['', 'Validation failed for tool "test":\n' + 'detail\n'.repeat(10) + '\n']) {
    const chat = new Conversation(() => {});
    chat.tool('x', 'bash', { command: 'test -f missing' });
    chat.result('x', text + 'Exit code: 9 · 0.001s', true);
    expect(display(chat)).toMatch(/Exit code: 9 · 0.001s[\s\S]*\$ test -f missing/);
  }
});
