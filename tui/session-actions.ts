import type { Client } from "./client.ts";
import { discoverProviders, type Provider } from "./login.ts";
import { projectSessions, revalidate, unchanged } from "./sessions.ts";
import type { Drafts } from "./drafts.ts";
import type { SessionStats } from "./session-stats.ts";

export class SessionActions {
  constructor(
    private readonly client: Client,
    private readonly drafts: Drafts,
    private readonly stats: SessionStats,
    private readonly exit: () => void,
  ) {}
  login?: Provider;
  private browsing = 0;
  cancelBrowse() {
    this.browsing++;
  }

  signIn(input: string) {
    const { scripted, ui, redraw, chat, editor, menu, session } = this.client;
    ui.scrollToBottom();
    // Never record login arguments in prompt history or forward them to Pi RPC.
    if (scripted)
      return chat.note(
        "The demo needs no account. Launch pi-hand without --demo to sign in.",
      );
    if (input !== "/login")
      return chat.note(
        "Use /login without arguments. Never enter keys in chat.",
        true,
      );
    const blocked = () =>
      chat.note(
        "Sign-in needs an empty session. Open pi-hand in a new terminal, use /login, then reopen this session.",
      );
    if (!this.fresh()) return blocked();
    chat.note(
      "Choose a provider. Pi will take over the terminal for sign-in, then pi-hand will reopen. Never enter keys in chat.",
    );
    // Reserve filter input immediately, even while the local catalog loads.
    const current = menu.choose("Loading Pi providers…", [], () => {});
    void discoverProviders()
      .then((providers) => {
        if (session.closing || !current()) return;
        if (!providers.length) throw Error("Empty provider registry");
        menu.choose("Sign in with Pi · type to filter", providers, (name) => {
          if (!this.fresh()) return blocked();
          const choice = providers.find((p) => p.name === name);
          if (!choice?.args)
            return chat.note(
              "Configure this provider outside Pi, then restart and use /model.",
            );
          this.login = choice;
          this.exit();
        });
        menu.change(editor.getText());
        redraw();
      })
      .catch(() => {
        if (session.closing || !current()) return;
        menu.dismiss();
        editor.setText("");
        chat.note(
          "Could not load providers. Check your Pi profile and retry /login.",
          true,
        );
        redraw();
      });
  }

  private fresh() {
    const { config, run, dialog, checkpoint, session } = this.client;
    return (
      session.ready &&
      !session.closing &&
      !session.syncing &&
      !this.drafts.pending &&
      !session.switching &&
      !this.drafts.occupied &&
      !run.busy &&
      !run.queued &&
      !checkpoint?.active &&
      !dialog.active &&
      session.state?.messageCount === 0 &&
      !session.observedSession &&
      !session.state.sessionName &&
      !session.state.isCompacting &&
      !session.state.isStreaming &&
      !config.args.includes("--continue") &&
      !config.args.includes("--session")
    );
  }

  async browse() {
    const {
      config,
      scripted,
      api,
      redraw,
      chat,
      run,
      editor,
      menu,
      dialog,
      checkpoint,
      session,
    } = this.client;
    if (scripted || config.args.includes("--no-session"))
      return chat.note("Session browsing requires saved sessions.", true);
    const id = session.state?.sessionId;
    const blocked = () =>
      !session.ready ||
      session.closing ||
      this.drafts.pending ||
      run.busy ||
      dialog.active ||
      this.drafts.occupied ||
      checkpoint?.active ||
      id !== session.state?.sessionId;
    if (!id || blocked())
      return chat.note(
        "Finish work, clear drafts and discard any checkpoint before switching.",
        true,
      );
    const current = ++this.browsing;
    try {
      const sessions = await projectSessions(config.cwd, id);
      if (current !== this.browsing || blocked() || editor.getText()) return;
      if (!sessions.length)
        chat.note("No other saved sessions in this project.");
      else
        menu.choose("Resume project session", sessions, async (name) => {
          const target = sessions.find((s) => s.name === name);
          if (!target || blocked()) return;
          const ticket = ++this.browsing;
          const valid = await revalidate(config.cwd, id, target).catch(
            () => false,
          );
          if (ticket !== this.browsing || blocked() || editor.getText()) return;
          if (!valid || !unchanged(target)) {
            chat.note(
              "Session changed or missing. Refresh with /resume.",
              true,
            );
            redraw();
            return;
          }
          session.ready = false;
          session.switching = target;
          this.stats.cancelStatus();
          session.syncing = undefined;
          api.send({ type: "switch_session", sessionPath: target.path });
        });
    } catch {
      chat.note("Could not list project sessions.", true);
    }
    redraw();
  }
}
