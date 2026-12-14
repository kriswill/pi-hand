import type { RpcExtensionUIRequest, RpcExtensionUIResponse } from '@earendil-works/pi-coding-agent';
import { Container, Text, type TUI } from '@earendil-works/pi-tui';
import { clean, paint } from './view.ts';
import { makeEditor } from './input.ts';

type Question = Extract<RpcExtensionUIRequest, { method: 'select' | 'input' | 'confirm' | 'editor' }>;

export function dialogs(ui: TUI, send: (reply: RpcExtensionUIResponse) => void, restore: () => void) {
  const panel = new Container();
  let pending: Question | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function close() {
    clearTimeout(timer);
    pending = undefined;
    panel.clear();
    restore();
  }
  function cancel() {
    if (!pending) return;
    send({ type: 'extension_ui_response', id: pending.id, cancelled: true });
    close();
  }
  function ask(q: Question) {
    // Never redirect keystrokes between overlapping dialogs.
    if (pending) { send({ type: 'extension_ui_response', id: q.id, cancelled: true }); return; }
    pending = q;
    const detail = q.method === 'confirm' ? `${q.message}\nType yes to confirm; Esc cancels.`
      : q.method === 'select' ? q.options.map((v, i) => `${i + 1}. ${v}`).join('\n') : '';
    panel.addChild(new Text(paint('accent', clean(`${q.title}\n${detail}`)), 1, 0));
    const input = makeEditor(ui, () => q.method === 'select' ? 'Enter a number' : 'Esc to cancel');
    if (q.method === 'editor') input.setText(q.prefill ?? '');
    input.onSubmit = (value) => {
      if (pending !== q) return;
      const base = { type: 'extension_ui_response' as const, id: q.id };
      if (q.method === 'confirm') send({ ...base, confirmed: value === 'yes' });
      else if (q.method === 'select') {
        const option = q.options[Number(value) - 1];
        if (option === undefined) return;
        send({ ...base, value: option });
      } else send({ ...base, value });
      close();
    };
    panel.addChild(input);
    ui.setFocus(input);
    if ('timeout' in q && q.timeout !== undefined) timer = setTimeout(close, q.timeout);
  }
  return { panel, ask, cancel, get active() { return !!pending; } };
}
