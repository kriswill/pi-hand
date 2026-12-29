import { WaitingQueue } from "./waiting.ts";
import { QueueControls } from "./queue-controls.ts";
import { Shell } from "./shell.ts";
import { Compaction } from "./compaction.ts";
import type { Workspace } from "../src/client-channel.ts";
import {
  CombinedAutocompleteProvider,
  ProcessTerminal,
} from "@earendil-works/pi-tui";
import type { ProgramStatus, TuiAltScreen } from "@earendil-works/pi-tui";
import type { themePreference } from "./theme.ts";
import { ThemeScreen } from "./theme.ts";
import type {
  RpcSessionState,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { root } from "./layout.ts";
import { followUpKey, installed } from "./platform.ts";
import type { FollowUpKey } from "./platform.ts";
import pkg from "../package.json" with { type: "json" };
import { updates } from "./update.ts";
import { activityClock, demoRate } from "./activity.ts";
import { editStage } from "./edit-stage.ts";
import { CopyControls } from "./copy.ts";
import { Conversation } from "./view.ts";
import { Run } from "./run.ts";
import { makeEditor } from "./input.ts";
import { CommandMenu } from "./commands.ts";
import { FileList } from "./at-list.ts";
import { Checkpoint } from "./checkpoint.ts";
import { dialogs } from "./dialog.ts";
import type { Options, connect } from "./rpc.ts";
import type { Target } from "./sessions.ts";
import type { Origin } from "./session-file.ts";
import type { Profile } from "./status.ts";
import { DevHandoff } from "./dev-handoff.ts";

import { mountScreen, presentationFooter } from "./screen.ts";
import { Restart } from "./restart.ts";
import type { readBoot } from "./restart.ts";
import { Drafts } from "./drafts.ts";
import { Playback } from "./playback.ts";
import { SessionStats } from "./session-stats.ts";
import { ModelControls } from "./model-controls.ts";
import { SessionSync } from "./session-sync.ts";
import { SessionActions } from "./session-actions.ts";
import { Events } from "./events.ts";
import { Submission } from "./submit.ts";
import { Keys } from "./keys.ts";
import type { ReloadDraft } from "./reload.ts";

export interface Controls {
  queue?: QueueControls;
  drafts: Drafts;
  models: ModelControls;
  stats: SessionStats;
  restart: Restart;
  playback: Playback;
  actions: SessionActions;
  exit: () => void;
}

export type Reply<C extends RpcResponse["command"]> = Extract<
  RpcResponse,
  { success: true; command: C }
>;

// One instance per connection. Never carry session identity or trust across a restart.
class Session {
  queue?: QueueControls;
  readonly shell = new Shell();
  readonly compaction = new Compaction();
  state?: RpcSessionState;
  observedSession?: string;
  trustedSession?: Workspace;
  setting?: string;
  switching?: Target;
  // Of a fork that has no file yet.
  origin?: Origin;
  syncing?: string;
  syncFailed = false;
  firstSync = true;
  ready = false;
  checkingOwner = false;
  // Verified, but its messages are not on screen. They wait for a busy run.
  awaitingHistory = false;
  commandPending = false;
  closing = false;
  usage: number | null = null;
  skills = 0;
  readonly profile: Profile = {};
  readonly widgets = new Map<string, { below: boolean; rows: Array<string> }>();
  readonly statuses = new Map<string, string>();
}

export type Client = ReturnType<typeof createClient>;

function screen(theme?: ReturnType<typeof themePreference>) {
  const terminal = new ProcessTerminal();
  const ui = new ThemeScreen(terminal, false, undefined, { mouse: true });
  ui.initialize(theme);
  const redraw = () => ui.requestRender();
  return { terminal, ui, redraw };
}
const ignore = () => false;
function preview() {
  const value: {
    intercept: (data: string) => boolean;
    show?: (raw?: string) => void;
    request?: (id: string, title: string, placeholder?: string) => boolean;
  } = { intercept: ignore };
  return value;
}
const dialogExtras = (session: Session) => ({
  footer: (width: number) => presentationFooter({ session }, width, ""),
  note: () => session.queue?.escapeNote,
});
function createClient(
  config: Options,
  scripted: boolean,
  api: ReturnType<typeof connect>,
  pending: () => { reason: string; hint?: string } | undefined,
  theme?: ReturnType<typeof themePreference>,
) {
  const session = new Session();
  const { terminal, ui, redraw } = screen(theme);
  const update = updates(pkg.version, scripted, process.env);
  const packaged = installed && existsSync(join(root, "bin/pi-hand.mjs"));
  const clock = activityClock(redraw);
  const edit = editStage(redraw, scripted ? demoRate : 1);
  const chat = new Conversation(redraw, scripted, simpleMode(config));
  const run = new Run(chat, config.devReload);
  const { editor, menu } = input(ui, terminal, run, session, config, pending);
  const checkpoint = config.workspace ? new Checkpoint(config.cwd) : undefined;
  const canRecover = () =>
    checkpoint?.allows(session.trustedSession, session.state?.sessionId) ??
    false;
  const status = (s: ProgramStatus["state"]) =>
    terminal.setProgramStatus({ app: "pi-hand", state: s });
  const dialog = dialogs(
    ui,
    (reply) => api.send(reply),
    () => {
      ui.setFocus(editor);
      clock(run.working && !session.closing);
      status(run.working ? "working" : "idle");
      redraw();
    },
    { ...dialogExtras(session), tell: (text) => chat.note(text) },
  );
  const presentation = preview();
  const devHandoff = config.devReload ? new DevHandoff() : undefined;
  return {
    config,
    scripted,
    session,
    api,
    ui,
    terminal,
    redraw,
    clock,
    edit,
    chat,
    run,
    editor,
    menu,
    dialog,
    checkpoint,
    canRecover,
    status,
    presentation,
    devHandoff,
    update,
    packaged,
  };
}

type Wiring = {
  theme?: ReturnType<typeof themePreference>;
  scripted: boolean;
  boot: ReturnType<typeof readBoot>;
  signedIn?: boolean;
  startup?: ReloadDraft;
  allowSubmit?: (text: string) => boolean;
  windows?: boolean;
  followUp?: FollowUpKey;
};
// Each RPC connection gets its own controllers. Only boot metadata and an
// explicitly held reload draft survive a frontend restart.
export function wire(
  config: Options,
  api: Client["api"],
  {
    scripted,
    boot,
    signedIn,
    startup,
    theme,
    allowSubmit,
    windows,
    followUp = windows ? "Ctrl+Q" : followUpKey(),
  }: Wiring,
) {
  const pending = () => restart.pending();
  const client = createClient(config, scripted, api, pending, theme);
  const { session } = client;
  client.menu.followUpKey = followUp;
  client.chat.copy = allowSubmit ? undefined : new CopyControls(client.redraw);
  // The isolated guest never asks the filesystem for matches.
  client.menu.files = allowSubmit ? undefined : new FileList(client);
  const drafts = new Drafts(client);
  const stats = new SessionStats(client);
  const playback = new Playback(client);
  const models = new ModelControls(client);
  const restart = new Restart(client, drafts, models, boot, startup, exit);
  // The scripted demo submits its own prompts, so there is nothing to review.
  const queue = scripted
    ? undefined
    : new QueueControls(client, drafts, new WaitingQueue(), shutdown, windows);
  const shared = { drafts, models, stats, restart, playback };
  const sync = new SessionSync(client, shared, signedIn);
  const actions = new SessionActions(client, drafts, sync, exit);
  const controls = { ...shared, actions, exit, queue };
  const events = new Events(client, controls, sync);
  const submission = new Submission(client, controls, sync, allowSubmit, queue);
  const { openContext, submit } = submission;
  mountScreen(client, drafts, restart.heldDraft, queue, openContext);
  const keys = new Keys(client, controls, submit, windows, queue, openContext);
  keys.bind();

  function exit() {
    if (!queue?.blockExit()) {
      shutdown();
    }
  }
  function shutdown() {
    if (session.closing) {
      restart.restarting = undefined;
      return;
    }
    stopWork(client, drafts);
  }
  return {
    client,
    sync,
    ...controls,
    shutdown,
    keys,
    events,
    submit,
  };
}

function stopWork(
  { dialog, run, session, api, edit, clock }: Client,
  drafts: Drafts,
) {
  session.closing = true;
  session.queue?.check();
  drafts.cancelPaste();
  edit.finish();
  clock(false);
  if (dialog.active) {
    dialog.cancel();
  }
  if (run.working) {
    api.send({ type: "abort" });
  }
  if (session.shell.running) {
    api.send({ type: "abort_bash" });
  }
  api.close();
}

function input(
  ui: TuiAltScreen,
  terminal: ProcessTerminal,
  run: Run,
  session: Session,
  config: Options,
  pending: () => { reason: string; hint?: string } | undefined,
) {
  const editor = makeEditor(
    ui,
    () =>
      !session.ready || session.commandPending
        ? ""
        : run.busy
          ? "Write to the model; it reads this before its next step"
          : run.compacting
            ? session.queue?.holds
              ? "Write the next prompt; it is sent after the compaction"
              : ""
            : "Ask anything · / commands · @ files",
    pending,
  );
  const menu = new CommandMenu(() => terminal.rows);
  editor.setAutocompleteProvider(
    new CombinedAutocompleteProvider([], config.cwd),
  );
  return { editor, menu };
}

function simpleMode(config: Options) {
  return !config.args.includes("--hand-pictx");
}
