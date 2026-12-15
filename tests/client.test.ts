import { readFileSync } from 'node:fs';
import { monochrome } from '../tui/activity.ts';
import { expect, test } from 'bun:test';
import { getCapabilities, setCapabilities, TuiAltScreen, VStack, type Terminal } from '@earendil-works/pi-tui';
import { initTheme } from '@earendil-works/pi-coding-agent';
import { Conversation, ConversationViewport, image, lines, paint, transcriptImage } from '../tui/view.ts';
import { options } from '../tui/options.ts';

const pixel = {
  type: 'image' as const, mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
};

test('Pi image component emits graphics for Kitty and iTerm2, dimensions elsewhere', () => {
  const caps = getCapabilities();
  try {
    for (const images of ['kitty', 'iterm2'] as const) {
      setCapabilities({ ...caps, images });
      const rows = image(pixel).render(80);
      const framed = transcriptImage(pixel).render(84);
      expect(framed).toHaveLength(15);
      expect(framed.every(row => row.startsWith(paint('dim', ' │') + '  '))).toBe(true);
      expect(framed.join('')).toContain(images === 'kitty' ? '\x1b_G' : '\x1b]1337;File=');
      expect(rows.join('')).toContain(images === 'kitty' ? '\x1b_G' : '\x1b]1337;File=');
    }
    setCapabilities({ ...caps, images: null });
    expect(transcriptImage(pixel).render(80).join('')).toContain('1x1');
  } finally { setCapabilities(caps); }
});

test('transcript graphics follow the allocated chat area, including height-only changes', () => {
  initTheme('dark');
  const caps = getCapabilities();
  try {
    for (const images of ['kitty', 'iterm2'] as const) {
      setCapabilities({ ...caps, images });
      let redraws = 0;
      const chat = new Conversation(() => redraws++);
      const viewport = new ConversationViewport(chat);
      const resize = (rows: number) => viewport.updateLayout(100, rows, () => {});
      resize(48);
      chat.picture(pixel);
      const large = viewport.render(102);
      expect(large.length).toBe(47);
      if (images === 'kitty') expect(large.join('')).toContain('c=94,r=47');
      resize(12);
      expect(viewport.render(102)).toHaveLength(11);
      resize(12);
      expect(redraws).toBe(1);
      resize(48);
      expect(viewport.render(102)).toHaveLength(47);
      expect(viewport.render(30).length).toBeLessThan(15);
      expect(viewport.render(5)).toHaveLength(0);
      resize(1);
      expect(viewport.render(102)).toHaveLength(1);
      expect(image(pixel, 6).render(102)).toHaveLength(6);
      chat.clear();
      resize(32);
      expect(redraws).toBe(3);
    }
  } finally { setCapabilities(caps); }
});

test('client honors Pi selection flags and does not accept mode changes or implicit trust', () => {
  const args = ['--tools', 'read', '--no-session', '--no-mcp', '--hand-strategy', 'pressure-aware'];
  expect(() => options(['--hand-strategy', 'invalid'])).toThrow(/size-aware, adaptive/);
  expect(options(args).args).toEqual(args);
  expect(options(['--hand-batch']).args).toEqual(['--hand-batch']);
  expect(() => options(['--hand-review-v1'])).toThrow();
  for (const mode of ['adaptive', 'size-aware'])
    expect(options(['--hand-strategy', mode]).args).toEqual(['--hand-strategy', mode]);
  for (const flag of ['--mode', '--approve', '--demo', '--model']) expect(() => options([flag])).toThrow();
});

test('Pi corrects scroll bounds on the requested second frame and clears Kitty placements', async () => {
  initTheme('dark');
  const caps = getCapabilities();
  const noop = () => {};
  let output = '';
  const terminal = {
    columns: 102, rows: 52, kittyProtocolActive: false, write(data) { output += data; },
    start: noop, stop: noop, drainInput: async () => {}, moveBy: noop, hideCursor: noop,
    showCursor: noop, clearLine: noop, clearFromCursor: noop, clearScreen: noop,
    setTitle: noop, setProgress: noop, setProgramStatus: noop,
  } satisfies Terminal;
  setCapabilities({ ...caps, images: 'kitty' });
  const ui = new TuiAltScreen(terminal);
  let editorRows = 4, redraws = 0;
  const chat = new Conversation(() => { redraws++; ui.requestRender(); });
  const viewport = new ConversationViewport(chat);
  chat.addChild(lines(() => Array(60).fill('earlier messages')));
  chat.picture(pixel);
  ui.setLayoutRoot(new VStack([
    { component: viewport, grow: 1, basis: 0 },
    { component: lines(() => Array(editorRows).fill('editor')) },
  ]));
  async function resize(rows: number, editor: number) {
    output = '';
    terminal.rows = rows;
    editorRows = editor;
    const before = redraws;
    ui.renderNow(); // Pi first measures the image using the previous allocation.
    expect(viewport.scrollTop).not.toBe(59);
    const deadline = Date.now() + 1000;
    while (viewport.scrollTop !== 59 && Date.now() < deadline) await Bun.sleep(5);
    expect(viewport.scrollTop).toBe(59); // one preceding row, then the whole image
    expect(viewport.viewportHeight).toBe(rows - editor);
    expect(viewport.isFollowingEnd).toBe(true);
    expect(redraws).toBe(before + 1);
    expect(ui.getScreenLines()[0]).toContain('earlier messages');
    expect(ui.getScreenLines()[rows - editor]).toContain('editor');
    const height = rows - editor - 1;
    expect(output).toContain(`c=${height * 2},r=${height},`);
    expect(output).toContain('\x1b_Ga=d,d=a,');
  }
  try {
    ui.start();
    expect(viewport.render(102)).toHaveLength(75);
    await resize(52, 4);
    await resize(22, 4);
    await resize(22, 9);
    await resize(52, 9);
    output = '';
    chat.clear();
    ui.renderNow();
    expect(viewport.scrollTop).toBe(0);
    expect(output).toContain('\x1b_Ga=d,d=a,');
    chat.picture(pixel);
    ui.renderNow();
    expect(output).toContain('c=84,r=42,');
  } finally { ui.stop(); setCapabilities(caps); }
  expect(output).toContain('\x1b_Ga=d,d=A,');
});

test.skipIf(monochrome)('PNG text fallback resizes at fixed width through the conversation', () => {
  initTheme('dark');
  const caps = getCapabilities();
  try {
    setCapabilities({ ...caps, images: null, trueColor: true });
    // Demo mode enables the Windows Terminal fallback on every platform.
    const chat = new Conversation(() => {}, true);
    chat.picture({ ...pixel, data: readFileSync(new URL('./assets/checks.png', import.meta.url)).toString('base64') });
    for (const rows of [21, 8, 21]) {
      chat.setViewportHeight(rows);
      const frame = chat.render(160);
      expect(frame).toHaveLength(rows - 1);
      expect(frame[0]).toContain('▀');
    }
  } finally { setCapabilities(caps); }
});
