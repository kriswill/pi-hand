// The native client with a model that is not there: whatever you ask, it answers the text of
// a file. Nothing leaves the computer, and your own settings and sessions stay out of it.
//   bun dev/native-demo.ts CLIENT REPLY.md
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { program } from "./client-program.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { removeFolder } from "../tests/native-terminal.ts";

const [client, reply] = process.argv.slice(2);
if (!client || !reply) {
  throw Error("usage: native-demo.ts CLIENT REPLY.md");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, server } = await import("../tests/fixture.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-demo-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
mkdirSync(cwd);
mkdirSync(agent);
await configure(agent);
writeFileSync(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
fixture.reply = readFileSync(reply, "utf8");
const { TERM = "", TERM_PROGRAM = "", COLORTERM = "" } = process.env;
const child = Bun.spawn(
  [
    ...program(client.startsWith("wasm") ? client : resolve(client)),
    "--no-mcp",
    "--provider",
    "localtest",
    "--model",
    "fixture",
  ],
  {
    cwd,
    env: {
      ...isolatedEnv(home, agent),
      TERM,
      TERM_PROGRAM,
      COLORTERM,
      LANG: "C.UTF-8",
      // It then leaves the clipboard of this computer alone.
      SSH_TTY: "/dev/pts/0",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
    },
    stdio: ["inherit", "inherit", "inherit"],
  },
);
for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) {
  process.on(signal, () => child.kill());
}
process.exitCode = await child.exited;
await server.stop(true);
await removeFolder(home);
