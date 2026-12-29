import type { QueueControls } from "./queue-controls.ts";
import { exclusive } from "./interruption.ts";
import type { Client, Controls } from "./client.ts";
import type { Attachments } from "./attachments.ts";
import type { SessionSync } from "./session-sync.ts";
import { helpPanel, resolveCommand } from "./commands.ts";
import { updateWarnings } from "./doctor.ts";

export class Submission {
  constructor(
    private readonly client: Client,
    private readonly controls: Controls,
    private readonly sync: SessionSync,
    private readonly allowSubmit: (text: string) => boolean = () => true,
    private readonly queue?: QueueControls,
  ) {}
  submit = (text: string, followUp = false) => {
    const { actions, exit, restart } = this.controls;
    const { devHandoff, chat } = this.client;
    const input = text.trim();
    if (!input) {
      return;
    }
    if (!this.allowSubmit(text)) {
      this.client.editor.setText(text);
      chat.note("Command unavailable in this isolated session.", true);
      return;
    }
    const action = resolveCommand(
      input,
      this.client.menu.items,
      !!restart.reload,
    );
    devHandoff?.reset();
    if (action.kind === "exit") {
      return exit();
    }
    if (this.client.session.shell.running) {
      this.client.editor.setText(text);
      chat.note("Wait for the shell or press Esc to cancel.");
      return;
    }
    if (action.kind === "login") {
      return actions.signIn(input);
    }

    if (action.kind === "reload") {
      return this.reload(action.arg);
    }
    if (action.kind === "sync") {
      return this.retrySync(text);
    }
    if (!this.ready(text) || this.replayDemo(input)) {
      return;
    }
    this.dispatch(action, text, followUp);
  };

  // The same as /context, from a key or a click: the draft stays where it is.
  openContext = () => {
    const { client, controls } = this;
    const { chat, menu, session, devHandoff } = client;
    const action = resolveCommand("/context", menu.items, false);
    if (menu.choosing || client.dialog.active) {
      return;
    }
    menu.dismiss();
    if (!this.allowSubmit("/context")) {
      chat.note("Command unavailable in this isolated session.", true);
    } else if (session.shell.running) {
      chat.note("Wait for the shell or press Esc to cancel.");
    } else if (!session.ready || controls.drafts.pending) {
      chat.note("Pi is busy preparing the session. Try again when ready.");
    } else if (action.kind === "error") {
      chat.note(action.message, true);
    } else {
      devHandoff?.reset();
      this.sendContext("/context", true);
    }
    client.redraw();
  };

  private reload(arg: string) {
    if (arg) {
      this.client.chat.note("Use /reload without arguments.", true);
      return;
    }
    this.controls.restart.reload?.request("Manual reload");
  }
  private ready(text: string) {
    const { session, editor, chat } = this.client;
    if (session.ready && !this.controls.drafts.pending) {
      return true;
    }
    editor.putBack(text);
    chat.note(
      /^\s*\/recover(?:\s|$)/u.test(text)
        ? this.stillHeld()
        : "Pi is busy preparing the session. Press Enter again when ready.",
    );
    return false;
  }
  private stillHeld() {
    const { session } = this.client;
    if (session.syncFailed) {
      return "Drafts stay held: the session could not be loaded. Enter /sync first, then /recover again.";
    }
    return this.controls.drafts.pending
      ? "Drafts stay held: Pi has not answered your last message yet. Press Enter again when it has."
      : "Drafts stay held: this session is still loading. Press Enter again after sync.";
  }

  private retrySync(text: string) {
    const { session, chat } = this.client;
    if (session.syncFailed && !session.ready && !this.controls.drafts.pending) {
      return this.sync.refresh(true);
    }
    if (this.ready(text)) {
      chat.note("No failed session refresh to retry.");
    }
  }

  private replayDemo(input: string) {
    const { scripted, run } = this.client;
    const { drafts, playback } = this.controls;
    if (scripted && input === "demo" && !run.busy && !drafts.pictures.count) {
      // A checkpoint retires pre-compaction measurements. Replay in a fresh sandbox session.
      playback.playSample = this.sync.replace("new_session");
      return true;
    }
    return false;
  }

  private dispatch(
    action: Exclude<
      ReturnType<typeof resolveCommand>,
      { kind: "login" | "exit" | "reload" | "sync" }
    >,
    text: string,
    followUp: boolean,
  ) {
    const { editor, ui, chat, redraw } = this.client;
    if (action.kind === "shell") {
      this.client.session.shell.start(this.client, action, text);
      redraw();
      return;
    }
    if (this.behind(action, text, followUp)) {
      redraw();
      return;
    }
    if (action.kind === "local" && action.cmd === "/compact") {
      this.compact(action.arg, text);
      redraw();
      return;
    }
    editor.addToHistory(text);
    ui.scrollToBottom();
    switch (action.kind) {
      case "error":
        chat.note(action.message, true);
        break;
      case "local":
        this.local(action.cmd, action.arg);
        break;
      case "context":
      case "remote":
      case "text":
        this.prompt(action, text, followUp);
        break;
    }
    redraw();
  }

  private compact(guidance: string, text: string) {
    const { client } = this;
    const reloading = !!this.controls.restart.reload?.pending;
    if (client.session.compaction.start(client, guidance, reloading)) {
      client.editor.addToHistory(text);
    } else {
      client.editor.putBack(text);
      // Pi says nothing when a run fails before it starts. Ask, so that an old
      // state refuses only once.
      if (client.session.state?.isStreaming) {
        this.sync.refresh();
      }
    }
  }

  // While earlier prompts wait here, a new one must not overtake them.
  // Extension commands never queue, so they still run at once.
  private behind(
    action: ReturnType<typeof resolveCommand>,
    text: string,
    followUp: boolean,
  ) {
    if (action.kind === "text") {
      const known = !!this.client.session.state?.model;
      return (
        !(known && this.unsupportedImages()) &&
        this.queue?.enqueue(text, followUp)
      );
    }
    return (
      action.kind === "remote" &&
      action.source !== "extension" &&
      this.queue?.enqueue(text, followUp, action.message)
    );
  }
  private copy() {
    const { chat, menu } = this.client;
    if (!chat.copy?.choose(menu, () => this.client.editor.setText(""))) {
      chat.note(
        "Nothing to copy yet. Expand commands to include their output.",
      );
    }
  }
  private local(cmd: string, arg: string) {
    const { actions, stats } = this.controls;
    switch (cmd) {
      case "/checkpoint":
      case "/diff":
      case "/undo":
      case "/discard":
        return this.workspace(cmd, arg);
      case "/status":
      case "/usage":
        return stats.show(cmd);
      case "/copy":
        return this.copy();
      case "/theme":
        return this.client.ui.themeCommand(this.client, arg);
      case "/update":
        return this.checkUpdate();
      case "/resume":
        return void actions.browse();
      case "/skills":
        return this.skillsList();
      default:
        return this.mutate(cmd, arg);
    }
  }
  private mutate(cmd: string, arg: string) {
    const { forks } = this.controls.actions;
    switch (cmd) {
      case "/fork":
        return forks.open();
      case "/clone":
        return forks.clone();
      case "/help":
        return this.client.chat.addChild(
          helpPanel(this.client.menu.items, this.client.menu.followUpKey),
        );
      case "/model":
      case "/effort":
      case "/rename":
      case "/new":
        return this.sessionCommand(cmd, arg);
      default:
        return this.draftCommand(cmd, arg);
    }
  }
  private draftCommand(cmd: string, arg: string) {
    const { drafts } = this.controls;
    const { chat } = this.client;
    switch (cmd) {
      case "/preview":
        return drafts.showPreview(arg);
      case "/detach":
        return drafts.detach(arg);
      case "/recover":
        return drafts.recover(arg);
      case "/image":
        return arg
          ? drafts.stagePath(arg)
          : chat.note("Usage: /image PATH", true);
    }
  }

  private workspace(cmd: string, arg: string) {
    const { chat, run, checkpoint, canRecover } = this.client;
    if (!checkpoint || !canRecover()) {
      chat.note("Requires --workspace and trusted pi-hand Bash.", true);
    } else if (run.busy) {
      chat.note("Wait for the run to finish first.", true);
    } else {
      try {
        chat.note(checkpoint.command(cmd, arg));
      } catch (error) {
        chat.note(String(error), true);
      }
    }
  }

  private checkUpdate() {
    const { scripted, redraw, chat, update, packaged, session } = this.client;
    void update.refresh().then((message) => {
      if (session.closing) {
        return;
      }
      chat.note(message);
      const warnings = scripted ? [] : updateWarnings();
      for (const line of warnings) {
        chat.note(line);
      }
      if (update.available && packaged && warnings.length) {
        chat.note(
          "Quit and use the same launcher by absolute path with --update. Verify the destination before confirming.",
        );
      } else if (update.available) {
        chat.note(
          packaged
            ? `For global npm or Bun installs, quit and run ${process.platform === "win32" ? "pi-hand.cmd" : "pi-hand"} --update. Otherwise use your original installer.`
            : "Update using your original installer.",
        );
      }
      redraw();
    });
  }

  private skillsList() {
    const { chat, menu } = this.client;
    const list = menu.items.filter((item) => item.source === "skill");
    chat.note(
      list.length
        ? list.map((item) => `/${item.name}  ${item.description}`).join("\n")
        : "No skill commands available.",
    );
  }

  private sessionCommand(
    cmd: "/model" | "/effort" | "/new" | "/rename",
    name: string,
  ) {
    const { models } = this.controls;
    const { api, chat, session, editor } = this.client;
    if (cmd === "/new") {
      this.sync.replace("new_session");
      return;
    }
    const blocker = exclusive(this.client);
    if (blocker) {
      return chat.note(`Before changing settings: ${blocker}.`, true);
    }
    if (cmd === "/rename") {
      if (name) {
        session.setting = api.send({ type: "set_session_name", name });
      } else {
        editor.setText("/rename ");
      }
    } else {
      models.request(cmd);
    }
  }

  private prompt(
    action: Extract<
      ReturnType<typeof resolveCommand>,
      { kind: "text" | "remote" | "context" }
    >,
    text: string,
    followUp: boolean,
  ) {
    const { drafts, playback } = this.controls;
    const { api, chat, editor } = this.client;
    if (action.kind === "context") {
      this.sendContext(text);
      return;
    }
    const slash = action.kind === "remote";
    if (!slash && this.unsupportedImages()) {
      chat.note("This model does not accept images. Use /detach.", true);
      editor.setText(text);
      return;
    }
    playback.cancel();
    const message = slash ? action.message : text;
    const staged =
      !slash && drafts.pictures.count ? drafts.pictures.current : undefined;
    const id = api.send({
      type: "prompt",
      message,
      images: staged?.map((item) => item.picture),
      streamingBehavior: followUp ? "followUp" : "steer",
    });
    if (id) {
      this.resetHandoff(slash);
      drafts.sent(id, { text, pictures: staged }, extensionCommand(action));
      this.record(id, { text, pictures: staged }, action, followUp);
      if (followUp) {
        this.forgetFollowUp(action);
      }
    }
    drafts.releaseStaged(staged);
    if (!id) {
      drafts.restore({ text, pictures: staged, unsent: true });
    }
  }
  // Pi keeps only the final text. Remember what was typed and attached.
  private record(
    id: string,
    {
      text,
      pictures = [],
    }: { text: string; pictures?: Attachments["current"] },
    action: ReturnType<typeof resolveCommand>,
    followUp: boolean,
  ) {
    this.queue?.handoff.sent(id, {
      text,
      pictures,
      lane: followUp ? "followUp" : "steer",
      message: action.kind === "remote" ? action.message : undefined,
    });
  }
  private unsupportedImages() {
    return (
      this.controls.drafts.pictures.count &&
      !this.client.session.state?.model?.input.includes("image")
    );
  }
  // Follow-up keys empty the editor with setText, which leaves the sent text in
  // undo. An extension command is not queued, so its text may still return.
  private forgetFollowUp(action: ReturnType<typeof resolveCommand>) {
    if (!extensionCommand(action)) {
      this.client.editor.forgetSent();
    }
  }
  private resetHandoff(slash: boolean) {
    this.client.devHandoff?.reset(
      !slash && !this.controls.restart.reload?.pending,
    );
  }
  private sendContext(text: string, kept = false) {
    const { api } = this.client;
    const { drafts } = this.controls;
    const id = api.send({
      type: "prompt",
      message: "/hand context review",
      streamingBehavior: "steer",
    });
    if (id) {
      drafts.sent(id, { text, kept }, true);
    } else if (kept) {
      this.client.chat.note("Context did not open: nothing was sent.", true);
    } else {
      this.controls.drafts.restore({ text, unsent: true });
    }
  }
}
// Only an extension command can switch sessions before Pi answers it.
function extensionCommand(action: ReturnType<typeof resolveCommand>) {
  return action.kind === "remote" && action.source === "extension";
}
