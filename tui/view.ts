import { monochrome } from './activity.ts';
import { getMarkdownTheme } from '@earendil-works/pi-coding-agent';
import { Container, Image, Markdown, Marked, MouseRegion, rgbColor, stripTerminalSequences, styleText,
  truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '@earendil-works/pi-tui';

export const palette = {
  dim: rgbColor(88, 88, 88), muted: rgbColor(160, 160, 160), accent: rgbColor(179, 139, 255),
  success: rgbColor(48, 220, 125), error: rgbColor(255, 92, 95), text: rgbColor(204, 204, 204),
};
export function paint(key: keyof typeof palette, text: string) {
  return monochrome ? text : styleText(text, { fg: palette[key] }, 'truecolor');
}
export function clean(text: string) {
  return stripTerminalSequences(text).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ');
}
const rail = paint('dim', ' │');
const branch = paint('dim', ' ├─ ');
const indent = rail + '  ';
export type Picture = { type: 'image'; data: string; mimeType: string };
export const image = (pic: Picture, maxHeightCells = 15) => new Image(pic.data, pic.mimeType,
  { fallbackColor: (text) => paint('muted', text) }, { maxHeightCells, maxWidthCells: 64 });

export function transcriptImage(pic: Picture): Component {
  const preview = image(pic);
  return {
    invalidate: () => preview.invalidate(),
    render: width => width < 6 ? [] : preview.render(width - 4).map(row => indent + row),
  };
}

export function lines(render: (width: number) => string[]): Component {
  return { render: (width) => width < 6 ? [] : render(width), invalidate() {} };
}

export class Conversation extends Container {
  private toggles: ((value: boolean) => void)[] = [];
  private expanded = false;
  private streaming = new Markdown('', 0, 0, getMarkdownTheme());
  private partial = '';
  private stream = lines((width) => this.partial ? [rail, ...this.streaming.render(width - 4)
    .map((line, i) => (i ? indent : branch) + (monochrome ? stripTerminalSequences(line) : line))] : []);
  private group?: { calls: Call[] };
  private calls = new Map<string, Call>();

  constructor(private redraw: () => void) { super(); }

  override clear() {
    super.clear();
    this.calls.clear();
    this.toggles.length = 0;
    this.group = undefined;
    this.partial = '';
    this.streaming.setText('');
    this.expanded = false;
  }

  private expandable(body: (width: number, open: boolean) => string[]) {
    let open = this.expanded;
    this.toggles.push((value) => { open = value; });
    this.addChild(new MouseRegion(lines((width) => body(width, open)), (event) => {
      if (event.type !== 'click' || event.button !== 'left') return;
      open = !open;
      this.redraw();
      return { handled: true };
    }));
  }

  toggle() {
    this.expanded = !this.expanded;
    this.toggles.forEach(set => set(this.expanded));
    this.redraw();
  }

  user(text: string) {
    this.group = undefined;
    this.addChild(lines(width => ['', ...wrapTextWithAnsi(clean(text), width - 4).map((line, i) => {
      const row = (i ? '   ' : ` ${paint('accent', '›')} `) + line;
      return monochrome ? row : styleText(row + ' '.repeat(Math.max(0, width - visibleWidth(row))),
        { bg: rgbColor(38, 38, 38) }, 'truecolor');
    })]));
  }

  delta(text: string) {
    if (!text) return;
    if (!this.partial) this.addChild(this.stream);
    this.partial += text;
    this.streaming.setText(clean(this.partial));
  }

  endDelta() {
    if (this.partial) this.removeChild(this.stream);
    this.partial = '';
    this.streaming.setText('');
  }

  prose(text: string) {
    if (!text.trim()) return;
    this.group = undefined;
    const source = clean(text);
    if (!/^ {0,3}(```|~~~)/m.test(source)) return this.markdown(source, false);
    // Split only top-level long fences. Keep surrounding prose (including conclusions)
    // visible, and let the native Markdown renderer lay out each section.
    let prose = '';
    for (const token of new Marked().lexer(source)) {
      if (token.type === 'code' && token.text.split('\n').length > 10) {
        this.markdown(prose, false);
        this.markdown(token.raw, true);
        prose = '';
      } else prose += token.raw;
    }
    this.markdown(prose, false);
  }

  private markdown(text: string, foldable: boolean) {
    if (!text.trim()) return;
    const markdown = new Markdown(text, 0, 0, getMarkdownTheme());
    const render = (width: number, open: boolean) => {
      const rendered = markdown.render(width - 4);
      const fold = foldable && !open && rendered.length > 8;
      const body = (fold ? rendered.slice(0, 8) : rendered).map((line, i) => (i ? indent : branch) + (monochrome ? stripTerminalSequences(line) : line));
      if (fold) body.push(indent + paint('muted', truncateToWidth(
        `… ${rendered.length - 8} more lines · click to expand`, width - 4)));
      return [rail, ...body];
    };
    if (foldable) this.expandable(render);
    else this.addChild(lines(width => render(width, true)));
  }

  tool(id: string, name: string, args: { command?: unknown; description?: unknown }) {
    const call: Call = { label: clean(typeof args?.description === 'string' ? args.description : name),
      command: clean(typeof args?.command === 'string' ? args.command : JSON.stringify(args) ?? ''), name };
    this.calls.set(id, call);
    if (name !== 'bash') this.group = undefined;
    if (!this.group) {
      const calls: Call[] = [];
      this.group = { calls };
      this.expandable((width, open) => renderCalls(calls, width, open));
    }
    this.group.calls.push(call);
    if (name !== 'bash') this.group = undefined;
  }

  result(id: string, text: string, failed: boolean) {
    const call = this.calls.get(id);
    if (!call) { this.note(text || 'Tool result', failed); return; }
    call.output = clean(text);
    call.failed = failed;
    this.calls.delete(id);
  }

  picture(pic: Picture) {
    this.group = undefined;
    this.addChild(transcriptImage(pic));
  }

  note(text: string, error = false) {
    this.group = undefined;
    this.addChild(lines(width => wrapTextWithAnsi(clean(text), width - 2)
      .map(line => paint(error ? 'error' : 'muted', ` ${line}`))));
  }

  finish(outcome: string, elapsed: number) {
    this.endDelta();
    this.group = undefined;
    for (const call of this.calls.values()) { call.failed = true; call.output = 'No completed result'; }
    this.calls.clear();
    const ok = outcome === 'Worked for';
    const icon = ok ? paint('success', '✓') : paint('error', '✗');
    const duration = elapsed < 60 ? `${elapsed.toFixed(1)}s`
      : `${Math.floor(elapsed / 60)}m ${String(Math.floor(elapsed % 60)).padStart(2, '0')}s`;
    this.addChild(lines(width => [rail, truncateToWidth(paint('dim', ' ╰─ ') + icon +
      paint('muted', ` ${outcome} ${duration}`), width)]));
  }
}

type Call = { name: string; command: string; label: string; output?: string; failed?: boolean };
function renderCalls(calls: Call[], width: number, open: boolean) {
  const failed = calls.filter(c => c.failed).length;
  const active = calls.find(c => c.output === undefined);
  const title = active?.label ?? (calls.length === 1 ? calls[0]!.label : `Ran ${calls.length} shell commands`);
  const summary = paint('muted', title.replace(/\s+/g, ' ')) + (failed ? paint('error', ` · ${failed} failed`) : '');
  const result = [rail, branch + truncateToWidth(summary, width - 4)];
  for (const c of calls) {
    if (!open && !c.failed) continue;
    const prefix = c.name === 'bash' ? '$ ' : `${c.name} `;
    const command = prefix + c.command;
    const output = c.output ?? 'Running…';
    const commandLines = open ? wrapTextWithAnsi(command, width - 4) : [truncateToWidth(command.replace(/\s+/g, ' '), width - 4)];
    const body = wrapTextWithAnsi(output, width - 4);
    for (const line of commandLines) result.push(indent + paint(c.failed ? 'error' : 'accent', line));
    if (!open && body.length > 6) result.push(indent + truncateToWidth('… click for full output', width - 4));
    for (const line of open ? body : body.slice(-6)) result.push(indent + paint('muted', line));
  }
  return result;
}
