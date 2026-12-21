// Disposable frontend. The real submission path is gated after menu completion,
// so typing fragments, recalling history or clicking a menu cannot start a shell.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture, server, configure } from "../tests/fixture.ts";
import { wire } from "../tui/client.ts";
import { connect } from "../tui/rpc.ts";
import { options } from "../tui/options.ts";
import { readBoot } from "../tui/restart.ts";
import { present } from "../src/values.ts";

const agent = present(process.env.PI_CODING_AGENT_DIR);
await mkdir(agent);
await configure(agent);
await writeFile(
  join(agent, "trust.json"),
  JSON.stringify({ [process.cwd()]: true }),
);
fixture.reply = "Offline fixture reply.";
fixture.usage = true;
const config = options([
  "--no-extensions",
  "--no-mcp",
  "--no-tools",
  "--provider",
  "localtest",
  "--model",
  "fixture",
]);
config.bin = join(import.meta.dir, "../scripts/bun-bin/pi");
const allowed =
  /^\/(?:context|help|status|usage|skills|theme|rename|new|quit|exit|hand)(?:\s|$)/u;
const api = connect(config, (event) => app.events.receive(event));
const app = wire(config, api, {
  scripted: false,
  boot: readBoot(),
  allowSubmit(text) {
    const input = text.trim();
    return (
      !input.startsWith("!") && (!input.startsWith("/") || allowed.test(input))
    );
  },
});
// The stock provider can list paths outside the disposable project before
// submission. Keep the command menu but never ask the filesystem for matches.
app.client.editor.setAutocompleteProvider({
  getSuggestions: async () => null,
  applyCompletion: (lines, cursorLine, cursorCol) => ({
    lines,
    cursorLine,
    cursorCol,
  }),
});
const { ui } = app.client;
process.once("SIGTERM", app.exit);
process.once("SIGHUP", app.exit);
try {
  ui.start();
  ui.watchTheme(() => !app.client.session.closing);
  app.sync.refresh(true);
  await api.run();
} finally {
  app.exit();
  ui.stop();
  await server.stop(true);
}
