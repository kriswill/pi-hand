import type { Client, Controls } from "./client.ts";
import type { SessionSync } from "./session-sync.ts";
import { helpPanel, localOnly } from "./commands.ts";
import { updateWarnings } from "./doctor.ts";

export class Submission {
  constructor(
    private readonly client: Client,
    private readonly controls: Controls,
    private readonly sync: SessionSync,
  ) {}
  submit = (text: string, followUp = false) => {
    const { actions, drafts, exit, playback, restart } = this.controls;
    const {
      scripted,
      api,
      ui,
      redraw,
      chat,
      run,
      editor,
      devHandoff,
      session,
    } = this.client;
    const input = text.trim();
    if (!input) return;
    const cmd = input.split(/\s/, 1)[0]!;
    devHandoff?.reset();
    if (cmd === "/login") return actions.signIn(input);
    if (input === "/exit" || input === "/quit") return exit();
    if (restart.reload && cmd === "/reload") {
      if (input === cmd) restart.reload.request("Manual reload");
      else chat.note("Use /reload without arguments.", true);
      return;
    }
    if (
      input === "/sync" &&
      session.syncFailed &&
      !session.ready &&
      !drafts.pending
    )
      return this.sync.refresh(true);
    if (!session.ready || drafts.pending) {
      editor.setText(text);
      chat.note(
        "Pi is busy preparing the session. Press Enter again when ready.",
      );
      return;
    }
    if (scripted && input === "demo" && !run.busy && !drafts.pictures.count) {
      // A checkpoint retires pre-compaction measurements. Replay in a fresh sandbox session.
      session.ready = false;
      playback.playSample = true;
      api.send({ type: "new_session" });
      return;
    }
    editor.addToHistory(text);
    ui.scrollToBottom();
    this.route(cmd, input, text, followUp);
    redraw();
  };

  private route(cmd: string, input: string, text: string, followUp: boolean) {
    const { actions, drafts, stats } = this.controls;
    const { chat, menu } = this.client;
    const arg = input.slice(cmd.length).trim();
    if (["/checkpoint", "/diff", "/undo", "/discard"].includes(cmd))
      return this.workspace(cmd, input);
    if (
      arg &&
      localOnly(cmd) &&
      !["/image", "/preview", "/detach", "/rename"].includes(cmd)
    )
      return chat.note(`Use ${cmd} without arguments.`, true);
    switch (cmd) {
      case "/status":
      case "/usage":
        return stats.show(cmd);
      case "/update":
        return this.checkUpdate();
      case "/resume":
        return void actions.browse();
      case "/help":
        return chat.addChild(helpPanel(menu.items));
      case "/skills":
        return this.skillsList();
      case "/model":
      case "/effort":
      case "/rename":
      case "/fork":
      case "/new":
        return this.sessionCommand(cmd, arg);
      case "/preview":
        return drafts.showPreview(arg);
      case "/detach":
        return drafts.detach(arg);
      case "/recover":
        return drafts.recover();
      case "/image":
        return arg
          ? drafts.stagePath(arg)
          : chat.note("Usage: /image PATH", true);
    }
    this.prompt(cmd, input, text, followUp);
  }

  private workspace(cmd: string, input: string) {
    const { chat, run, checkpoint, canRecover } = this.client;
    if (!checkpoint || !canRecover())
      chat.note("Requires --workspace and trusted pi-hand Bash.", true);
    else if (run.busy) chat.note("Wait for the run to finish first.", true);
    else if ((cmd === "/diff" || cmd === "/discard") && input !== cmd)
      chat.note(`Use ${cmd} without arguments.`, true);
    else {
      try {
        chat.note(checkpoint.command(cmd, input.slice(cmd.length).trim()));
      } catch (error) {
        chat.note(String(error), true);
      }
    }
  }

  private checkUpdate() {
    const { scripted, redraw, chat, update, packaged, session } = this.client;
    void update.refresh().then((message) => {
      if (session.closing) return;
      chat.note(message);
      const warnings = scripted ? [] : updateWarnings();
      for (const line of warnings) chat.note(line);
      if (update.available && packaged && warnings.length) {
        chat.note(
          "Quit and use the same launcher by absolute path with --update. Verify the destination before confirming.",
        );
      } else if (update.available)
        chat.note(
          packaged
            ? `For global npm or Bun installs, quit and run ${process.platform === "win32" ? "pi-hand.cmd" : "pi-hand"} --update. Otherwise use your original installer.`
            : "Update using your original installer.",
        );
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
    cmd: "/model" | "/effort" | "/new" | "/fork" | "/rename",
    name: string,
  ) {
    const { models } = this.controls;
    const { api, chat, run, editor, checkpoint, session } = this.client;
    if (checkpoint?.active && ["/fork", "/new"].includes(cmd))
      return chat.note(
        "Use /discard to forget the checkpoint before switching.",
        true,
      );
    if (run.busy)
      return chat.note(
        cmd === "/new"
          ? "Wait for the run to finish before starting a new session."
          : "Wait for the run to finish first.",
        cmd !== "/new",
      );
    if (cmd === "/rename") {
      if (name) api.send({ type: "set_session_name", name });
      else editor.setText("/rename ");
    } else if (cmd === "/fork" || cmd === "/new") {
      session.ready = false;
      api.send({ type: cmd === "/fork" ? "clone" : "new_session" });
    } else models.request(cmd);
  }

  private prompt(cmd: string, input: string, text: string, followUp: boolean) {
    const { drafts, playback, restart } = this.controls;
    const { api, chat, editor, menu, devHandoff, session } = this.client;
    if (
      input === "/context" &&
      menu.items.some((c) => c.name === "context" && !c.source)
    ) {
      const id = api.send({
        type: "prompt",
        message: "/hand context",
        streamingBehavior: "steer",
      });
      if (id) drafts.sent(id, { text });
    } else if (
      input.startsWith("!") ||
      (cmd.startsWith("/") &&
        !menu.items.some((c) => c.source && c.name === cmd.slice(1)))
    ) {
      chat.note("Unsupported command. Use /help for available controls.", true);
    } else {
      if (
        drafts.pictures.count &&
        !cmd.startsWith("/") &&
        !session.state?.model?.input.includes("image")
      ) {
        chat.note("This model does not accept images. Use /detach.", true);
        editor.setText(text);
        return;
      }
      playback.cancel();
      const slash = cmd.startsWith("/");
      const message = slash ? input.replace(/^(\S+)\s+/, "$1 ") : text;
      const staged =
        !slash && drafts.pictures.count ? drafts.pictures.current : undefined;
      const id = api.send({
        type: "prompt",
        message,
        images: staged?.map((item) => item.picture),
        streamingBehavior: followUp ? "followUp" : "steer",
      });
      if (id) {
        devHandoff?.reset(!slash && !restart.reload?.pending);
        drafts.sent(id, { text, pictures: staged });
        if (staged) drafts.pictures.show();
      }
    }
  }
}
