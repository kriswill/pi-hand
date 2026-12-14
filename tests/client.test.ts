import { expect, test } from 'bun:test';
import { getCapabilities, setCapabilities } from '@earendil-works/pi-tui';
import { image, paint, transcriptImage } from '../tui/view.ts';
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
      expect(framed.every(row => row.startsWith(paint('dim', ' │') + '  '))).toBe(true);
      expect(framed.join('')).toContain(images === 'kitty' ? '\x1b_G' : '\x1b]1337;File=');
      expect(rows.join('')).toContain(images === 'kitty' ? '\x1b_G' : '\x1b]1337;File=');
    }
    setCapabilities({ ...caps, images: null });
    expect(transcriptImage(pixel).render(80).join('')).toContain('1x1');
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
