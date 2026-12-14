import { readFileSync, statSync } from 'node:fs';
import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import { Editor, getImageDimensions, truncateToWidth, type TUI } from '@earendil-works/pi-tui';
import { paint, type Picture } from './view.ts';

export function makeEditor(ui: TUI, hint: () => string) {
  return new class extends Editor {
    override render(width: number) {
      const rows = super.render(width);
      if (width >= 8 && rows[1]?.startsWith('  ')) {
        const line = rows[1].slice(2);
        rows[1] = paint('accent', '› ') + (this.getText() ? line :
          line.trimEnd() + paint('muted', truncateToWidth(hint(), width - 4)));
      }
      return rows;
    }
  }(ui, { borderColor: (s) => paint('dim', s), selectList: getSelectListTheme() }, { paddingX: 2 });
}

const max = 10 * 1024 * 1024;
export function attachment(path: string): Picture {
  const file = statSync(path);
  if (!file.isFile() || file.size > max) throw new Error('Choose a regular image file up to 10 MiB.');
  const data = readFileSync(path).toString('base64');
  for (const mimeType of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
    if (getImageDimensions(data, mimeType)) return { type: 'image', mimeType, data };
  }
  throw new Error('Expected a PNG, JPEG, GIF or WebP image.');
}
