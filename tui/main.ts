import { statusPanel, type Profile } from './status.ts';
import { join } from 'node:path';
import { CombinedAutocompleteProvider, Container, ProcessTerminal, ScrollView, TuiAltScreen,
  VStack, matchesKey, truncateToWidth, type ProgramStatus } from '@earendil-works/pi-tui';
import { initTheme, type RpcSessionState } from '@earendil-works/pi-coding-agent';
import { footerLine } from '../src/presentation.ts';
import { Conversation, clean, image, lines, paint, type Picture } from './view.ts';
import { dialogs } from './dialog.ts';
import { makeEditor, attachment } from './input.ts';
import { connect, type Event, type Options } from './rpc.ts';
import { demo, options, usage } from './options.ts';
import { Run } from './run.ts';

const help = `/status: session overview · /hand stats: usage by call, run and branch
/hand context: inspect and manage older Bash pairs
Enter: send or steer · Alt+Enter: follow up · Esc: interrupt · Ctrl+O: expand all
Click a script or tool to toggle details. Page Up/Down: scroll. Ctrl+D on empty input: exit.
/recover: restore a rejected draft · /image PATH: stage an image · /detach: remove it · /new: new Pi session · /exit: quit`;

async function start(config: Options, scripted: boolean) {
  initTheme('dark');
  const terminal = new ProcessTerminal();
  const ui = new TuiAltScreen(terminal, false, undefined, { mouse: true });
  const redraw = () => ui.requestRender();
  const chat = new Conversation(redraw);
  const run = new Run(chat);
  const editor = makeEditor(ui, () => run.busy ? 'Write to the model; it reads this before its next step'
    : 'Ask anything · / commands · @ files');
  const previews = new Container();
  const statuses = new Map<string, string>();
  const api = connect(config, receive);
  let state: RpcSessionState | undefined;
  let usage: number | null = null;
  let ready = false;
  let closing = false;
  let playSample = scripted;
  let pending: Picture | undefined;
  type Draft = { text: string; picture?: Picture };
  let submitting: (Draft & { id: string }) | undefined;
  const rejected: Draft[] = [];
  let syncing: string | undefined;
  let outstanding = new Set<string>();
  let changedSession = false;
  let syncFailed = false;
  const profile: Profile = {};
  let skills = 0;
  let statusRequest: { id?: string; state?: RpcSessionState } | undefined;
  const commands = new Set<string>();
  const viewport = new ScrollView(chat, { primary: true, follow: 'end' });
  const status = (s: ProgramStatus['state']) => terminal.setProgramStatus({ app: 'pi-hand', state: s });
  const dialog = dialogs(ui, api.send, () => {
    ui.setFocus(editor);
    status(run.busy ? 'working' : 'idle');
    redraw();
  });
  const progress = lines(width => {
    const rows = [];
    if (!ready) rows.push(state ? 'Loading session…' : 'Starting Pi…');
    if (run.queued) rows.push(`${run.queued} queued`);
    if (run.busy) rows.push(paint('accent', '● ') + paint('muted', run.progress));
    return rows.map(s => truncateToWidth(' ' + s, width));
  });
  const footer = lines(width => {
    const name = [state?.model?.id ?? 'No model', state?.thinkingLevel].filter(Boolean).join(' · ');
    const hint = run.busy ? 'enter queues a message' : '/help for shortcuts';
    const line = footerLine(width - 4, name, usage, s => paint('accent', s), hint, s => paint('dim', s));
    return [paint('muted', '  ' + line), ...Array.from(statuses.values(), text =>
      truncateToWidth(clean(text).replace(/\s+/g, ' '), width))];
  });
  const outsideDialog = () => !dialog.active;
  ui.setLayoutRoot(new VStack([
    { component: viewport, grow: 1, basis: 0 },
    { component: dialog.panel, visible: () => dialog.active, shrink: 0 },
    ...[progress, previews, editor, footer].map(component => ({ component, visible: outsideDialog })),
  ]));
  function header() {
    chat.addChild(lines(width => ['', paint('accent', '  π   pi-hand') +
      paint('muted', scripted ? '   ·   local demo' : '   ·   Pi RPC'),
      `      ${clean(config.cwd)}`, ''].map(l => truncateToWidth(l, width))));
    if (scripted) chat.note('Local demo · Click the tool row, or type demo to replay. No live provider.');
  }
  header();
  function stage(pic?: Picture, name = 'restored image') {
    pending = pic;
    previews.clear();
    if (!pic) return;
    previews.addChild(image(pic, 6));
    previews.addChild(lines(width => [truncateToWidth(` Attached: ${clean(name)} · /detach to remove`, width)]));
  }
  function restore(draft: Draft) {
    if (editor.getText() || pending) {
      rejected.push(draft);
      chat.note('Rejected draft saved. Use /recover with an empty editor and no staged image.');
    } else {
      editor.setText(draft.text);
      stage(draft.picture);
    }
  }
  function refresh(block = false) {
    if (block) { statusRequest = undefined; ready = false; syncFailed = false; }
    syncing = api.send({ type: 'get_state' });
  }
  function receive(e: Event) {
    if (e.type === 'extension_error') {
      chat.note(`Extension error (${e.event}): ${e.error}`, true);
    } else if (e.type === 'response') {
      if (submitting && submitting.id === e.id) {
        if (!e.success) restore(submitting);
        submitting = undefined;
      }
      if (!e.success) {
        if (e.id === statusRequest?.id) statusRequest = undefined;
        chat.note(e.error, true);
        if (e.command === 'new_session') refresh(true);
        if (!ready && ['get_state', 'get_messages', 'get_commands'].includes(e.command)) {
          syncFailed = true;
          chat.note('Session refresh failed. Enter /sync to retry or /exit to quit.', true);
        }
      } else switch (e.command) {
        case 'prompt':
          if (e.data.disposition === 'handled') refresh(true);
          break;
        case 'get_state': {
          if (statusRequest && e.id === statusRequest.id) {
            statusRequest = { state: e.data, id: api.send({ type: 'get_session_stats' }) };
            break;
          }
          if (e.id !== syncing) break;
          const changed = state?.sessionId !== e.data.sessionId;
          state = e.data;
          api.send({ type: 'get_session_stats' });
          changedSession ||= changed;
          if (changedSession || !ready) {
            ready = false;
            outstanding = new Set(['get_commands', 'get_messages']);
            api.send({ type: 'get_messages' });
            api.send({ type: 'get_commands' });
          }
          break;
        }
        case 'get_session_stats':
          if (statusRequest && e.id === statusRequest.id) {
            const snapshot = statusRequest.state;
            statusRequest = undefined;
            if (snapshot && snapshot.sessionId === e.data.sessionId && snapshot.sessionId === state?.sessionId) {
              state = snapshot;
              chat.addChild(statusPanel(snapshot, e.data, profile, skills));
              ui.scrollToBottom();
            } else chat.note('Session changed. Retry /status.', true);
          }
          if (state?.sessionId === e.data.sessionId) usage = e.data.contextUsage?.percent ?? null;
          break;
        case 'get_messages':
          run.reconcile(e.data.messages, changedSession, () => {
            run.queued = 0;
            stage();
            rejected.length = 0;
            chat.clear();
            header();
          });
          changedSession = false;
          break;
        case 'get_commands': {
          const local = ['help', 'status', 'new', 'exit', 'image', 'detach', 'recover'];
          skills = e.data.commands.filter(c => c.source === 'skill').length;
          commands.clear();
          for (const c of e.data.commands) commands.add(c.name);
          editor.setAutocompleteProvider(new CombinedAutocompleteProvider(
            [...new Set([...local, ...commands])].map(name => ({ name })), config.cwd));
          break;
        }
        case 'new_session': refresh(true); break;
      }
      if (e.success && outstanding.delete(e.command) && outstanding.size === 0) {
        ready = true;
        status(run.busy ? 'working' : 'idle');
        if (playSample) {
          playSample = false;
          api.send({ type: 'prompt', message: 'Which checks passed in the sample report?',
            images: [attachment(join(import.meta.dir, '../tests/assets/checks.png'))] });
        }
      }
    } else if (e.type === 'extension_ui_request') {
      switch (e.method) {
        case 'notify': chat.note(e.message, e.notifyType === 'error'); break;
        case 'setStatus':
          if (e.statusKey === 'pi-hand:auth') profile.auth = e.statusText;
          else if (e.statusKey === 'pi-hand:account') profile.account = e.statusText;
          else if (e.statusKey === 'pi-hand:mcp') profile.mcp = e.statusText;
          else if (e.statusKey !== 'pi-hand') {
            if (e.statusText) statuses.set(e.statusKey, e.statusText);
            else statuses.delete(e.statusKey);
          }
          break;
        case 'setWidget':
          if (e.widgetLines) statuses.set(e.widgetKey, e.widgetLines.join(' '));
          else statuses.delete(e.widgetKey);
          break;
        case 'setTitle': break;
        case 'set_editor_text': if (!editor.getText()) editor.setText(e.text); break;
        default: dialog.ask(e); status('blocked'); break;
      }
    } else {
      if (e.type === 'thinking_level_changed' && state) state.thinkingLevel = e.level;
      const label = run.event(e);
      if (e.type === 'agent_start') status('working');
      if (label) {
        status(label === 'Failed after' ? 'error' : 'done');
        refresh();
      }
    }
    redraw();
  }
  function exit() {
    if (closing) return;
    closing = true;
    if (dialog.active) dialog.cancel();
    if (run.busy) api.send({ type: 'abort' });
    api.close();
  }
  function submit(text: string, followUp = false) {
    const input = text.trim();
    if (!input) return;
    const cmd = input.split(/\s/, 1)[0]!;
    if (input === '/exit') return exit();
    if (input === '/sync' && syncFailed && !ready && !submitting) return refresh(true);
    if (!ready || submitting) { editor.setText(text); chat.note('Pi is busy preparing the session. Press Enter again when ready.'); return; }
    editor.addToHistory(text);
    ui.scrollToBottom();
    if (cmd === '/status') statusRequest = { id: api.send({ type: 'get_state' }) };
    else if (input === '/help') chat.note(help);
    else if (input === '/detach') stage();
    else if (input === '/recover') {
      const draft = rejected.pop();
      if (draft) restore(draft);
      else chat.note('No rejected draft to recover.');
    }
    else if (cmd === '/image') {
      stage();
      try {
        const path = input.slice(6).trim();
        if (!path) throw new Error('Usage: /image PATH');
        stage(attachment(path), path);
      } catch (error) { chat.note(String(error), true); }
    } else if (input === '/new') {
      if (!run.busy) { ready = false; api.send({ type: 'new_session' }); }
      else chat.note('Wait for the run to finish before starting a new session.');
    } else if (input.startsWith('!') || (cmd.startsWith('/') && !commands.has(cmd.slice(1)))) {
      chat.note('Unsupported command. Use /help for available controls.', true);
    } else {
      if (pending && !state?.model?.input.includes('image')) {
        chat.note('This model does not accept images. Use /detach.', true);
        editor.setText(text);
        return;
      }
      const slash = cmd.startsWith('/');
      const message = slash ? input.replace(/^(\S+)\s+/, '$1 ') : text;
      const picture = slash ? undefined : pending;
      const id = api.send({ type: 'prompt', message, images: picture ? [picture] : undefined,
        streamingBehavior: followUp ? 'followUp' : 'steer' });
      if (id) submitting = { id, text, picture };
      if (picture) stage();
    }
    redraw();
  }
  editor.onSubmit = submit;
  ui.setFocus(editor);
  ui.addInputListener(data => {
    if (dialog.active) {
      if (matchesKey(data, 'escape') || matchesKey(data, 'ctrl+c')) dialog.cancel();
      else if (dialog.readable()) return;
    } else if (matchesKey(data, 'ctrl+o')) chat.toggle();
    else if (matchesKey(data, 'ctrl+d') && !editor.getText()) exit();
    else if (matchesKey(data, 'ctrl+c')) {
      if (run.busy) api.send({ type: 'abort' });
      else if (editor.getText()) editor.setText('');
      else exit();
    } else if (matchesKey(data, 'escape') && run.busy && !editor.isShowingAutocomplete()) {
      api.send({ type: 'abort' });
    } else if (matchesKey(data, 'alt+enter')) {
      const draft = editor.getExpandedText();
      editor.setText('');
      submit(draft, true);
    } else return;
    return { consume: true };
  });
  const tick = setInterval(() => { if (run.busy) redraw(); }, 500);
  process.once('SIGTERM', exit);
  process.once('SIGINT', exit);
  try {
    ui.start();
    refresh(true);
    await api.run();
  } finally {
    clearInterval(tick);
    api.close();
    status('clear');
    ui.stop();
  }
}

const args = process.argv.slice(2);
if (args.includes('--help')) console.log(usage + '\n' + help);
else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('pi-hand requires an interactive terminal.');
  process.exitCode = 1;
} else {
  const sandbox = args.length === 1 && args[0] === '--demo' ? await demo() : undefined;
  try { await start(sandbox?.config ?? options(args), !!sandbox); }
  catch (error) { console.error(clean(String(error))); process.exitCode = 1; }
  finally { await sandbox?.dispose(); }
}
