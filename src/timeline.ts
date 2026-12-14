import { wrapTextWithAnsi } from '@earendil-works/pi-tui';

/** Only reflow unambiguous prose. Pi owns block Markdown and code wrapping. */
export function timeline(text: string, width: number, user: boolean): string {
  if (width < 8 || !/^[\p{L}\p{N}]/u.test(text) || /^[^\n]*\||^\d+[.)]\s|^[^\n]+\n[=-]+(?:\n|$)/.test(text)) return text;
  if (/`|^ {0,3}(?:=+|-+)[ \t]*$/m.test(text)) return text;
  const prefix = user ? '› ' : '├─ ';
  if (/:\/\/|[\t\r\x1b|<>\[\]*_~#$\\]|^\s*\d+[.)]\s|^[ +\-]/m.test(text)) return prefix + text;
  const continuation = user ? '  ' : '│  ';
  const rows = text.split('\n').flatMap((line) => wrapTextWithAnsi(line, width - prefix.length));
  return rows.map((line, index) => (index === 0 ? prefix : continuation) + line).join('\n');
}
