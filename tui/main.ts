import { themePreference } from "./theme.ts";
import { resumeFlags } from "./launch.ts";
import { shortSession } from "./resume.ts";
import { ReloadDraft } from "./reload.ts";
import { root, usesBun } from "./layout.ts";
import { doctor, resumeLauncher } from "./doctor.ts";
import { signIn } from "./login.ts";

import { InstallFailure, selfUpdate } from "./self-update.ts";
import { setup } from "./bun-launcher.ts";
import {
  backend,
  checkoutLauncher,
  installed,
  piCommand,
  resumeCommand,
  trustHelp,
} from "./platform.ts";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import pkg from "../package.json" with { type: "json" };
import { resolve, join } from "node:path";
import { existsSync, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { connect, HandFlagConflict } from "./rpc.ts";
import type { Options } from "./rpc.ts";
import { demo, options } from "./options.ts";
import { completions } from "./completions.ts";
import { icon, setupHerdr } from "./herdr.ts";
import { help, mistake } from "./help.ts";
import { Mistake, words } from "./words.ts";
import { clean } from "./view.ts";
import { wire } from "./client.ts";
import { questionFor } from "../src/config/trust.ts";
import { repeatAnswer } from "../src/config/trusted.ts";
import { askTrust } from "./trust-dialog.ts";
import { readBoot } from "./restart.ts";
import { clientFlag, isClientFlag, prepare } from "../src/config/launch.ts";
import type { Settled } from "../src/config/launch.ts";
import { launchWasm } from "./wasm-launch.ts";

const npm = installed && existsSync(join(root, "bin/pi-hand.mjs"));
// A profile chosen for this launch may be missing from the next one.
function ownTrust() {
  const { bin, entry, runtimeArgs = [] } = npm ? backend() : {};
  if (!bin || !entry) {
    return undefined;
  }
  const profile = process.env.PI_CODING_AGENT_DIR
    ? resolve(getAgentDir())
    : undefined;
  return trustHelp(
    piCommand({ bin, entry, runtimeArgs }, profile),
    resumeLauncher("npm", process.cwd(), true),
    profile,
  );
}
function resume(file: string, config: Options, id: string) {
  const { cwd } = config;
  const session = resolve(cwd, file);
  const key = shortSession(cwd, session, id);
  const mode = npm ? "npm" : installed ? "zip" : "source";
  const command =
    cwd === root && checkoutLauncher
      ? "bun start"
      : resumeLauncher(mode, cwd, !!key);
  const hint = resumeCommand(
    root,
    session,
    process.platform === "win32",
    npm,
    usesBun,
    key,
    command,
  );
  if (!hint) {
    return;
  }
  try {
    const saved = statSync(session);
    if (!saved.isFile() || !saved.size) {
      return;
    }
  } catch {
    return;
  }
  const flags = resumeFlags(config);
  if (flags) {
    console.log(
      [hint, ...(keepToday ? ["--no-wasm"] : []), ...flags].join(" "),
    );
  }
}

function isPreview(value: unknown): value is {
  viewer: (client: ReturnType<typeof wire>["client"]) => (raw?: string) => void;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "viewer" in value &&
    typeof value.viewer === "function"
  );
}
async function mountPreview(client: ReturnType<typeof wire>["client"]) {
  if (
    !client.config.devReload ||
    client.config.cwd !== root ||
    process.platform === "win32"
  ) {
    return;
  }
  const entry = join(root, "dev/viewer.ts");
  const mod: unknown = await import(entry);
  if (!isPreview(mod)) {
    throw Error("Missing dev preview");
  }
  client.presentation.show = mod.viewer(client);
}
async function start(
  config: Options,
  scripted: boolean,
  signedIn?: boolean,
  startup?: ReloadDraft,
) {
  // connect dispatches events only once api.run() starts.
  let app: ReturnType<typeof wire>;
  const api = connect(config, (event) => app.events.receive(event));
  try {
    app = wire(config, api, {
      scripted,
      boot,
      signedIn,
      startup,
      theme: scripted ? undefined : themePreference(),
    });
  } catch (error) {
    api.close();
    throw error;
  }
  const { client, shutdown, restart, sync } = app;
  const { ui, redraw, update, packaged, session } = client;
  const removeSignals = app.keys.listenForShutdown(shutdown);
  try {
    await mountPreview(client);
    ui.start();
    app.actions.watchPaste();
    ui.watchTheme(() => !session.closing);
    sync.refresh(true);
    if (packaged && !update.disabled) {
      void update.refresh().then(() => {
        if (!session.closing && update.available) {
          redraw();
        }
      });
    }
    await api.run();
  } catch (error) {
    if (restart.late.text) {
      throw new Error(`${error}\n${lostDraft}`, { cause: error });
    }
    throw error;
  } finally {
    process.off("SIGTERM", shutdown);
    await stop(app).finally(removeSignals);
  }
  if (restart.restarting && checkoutLauncher) {
    return restart.finish();
  }
  if (restart.late.text) {
    console.error(lostDraft);
  }
  if (app.actions.login) {
    return app.actions.login;
  }
  offerResume(app, config, scripted);
  return undefined;
}
function offerResume(
  app: ReturnType<typeof wire>,
  config: Options,
  scripted: boolean,
) {
  const { session } = app.client;
  const { ready, syncFailed, state, observedSession } = session;
  // Only after successful RPC shutdown, not during a switch or an unresolved command.
  if (
    ready &&
    !syncFailed &&
    !app.drafts.pending &&
    !scripted &&
    !config.args.includes("--no-session") &&
    state?.sessionFile &&
    (state.messageCount > 0 || observedSession === state.sessionId)
  ) {
    resume(state.sessionFile, config, state.sessionId);
  }
}

async function stop({ client, restart, stats }: ReturnType<typeof wire>) {
  const { ui, terminal, update, clock, edit, api, status, session } = client;
  stats.cancel();
  restart.reload?.close();
  session.closing = true;
  update.stop();
  edit.finish();
  clock(false);
  api.close();
  status("clear");
  try {
    // drainInput disables input dispatch. Keep dispatch live until stop on
    // restart; any printable residue is an unsent draft, never replayed.
    if (process.platform === "win32" && !restart.restarting) {
      await terminal.drainInput(250, 80);
    }
  } finally {
    ui.stop({ preserveScreen: true });
  }
}

async function confirmIsolation(error: HandFlagConflict) {
  console.error(clean(error.message));
  console.error(
    "Duplicate --hand flags. Check `pi list` and Pi extension directories for multiple pi-hand copies.",
  );
  console.error(
    "Retry with pi-hand only? --no-extensions disables other extensions, including MCP and extension-based safeguards, for this run.",
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise<boolean>((resolve) => {
      rl.once("close", () => resolve(false));
      rl.once("SIGINT", () => resolve(false));
      rl.question("Type yes to retry, or Enter to cancel: ", (answer) =>
        resolve(answer === "yes"),
      );
    });
  } finally {
    rl.close();
  }
}

const lostDraft =
  "Reload failed. Unsent text held during reload was not saved or sent. Please re-enter it.";
const boot = readBoot();
// Only for the process that has just started. What it starts has a name of its own.
delete process.env.PI_HAND_TYPED;
const given = said();
const args = (given ?? []).filter((arg) => !isClientFlag(arg));
// Without --no-wasm, the settings could open this session in the other client.
let keepToday = false;
if (!given) {
  process.exitCode = 1;
} else if (args.length === 1 && args[0] === "--version") {
  console.log(`pi-hand ${pkg.version}`);
} else if (args.length === 1 && args[0] === "--doctor") {
  console.log(doctor());
} else if (args.length === 1 && args[0]?.startsWith("--completions")) {
  console.log(completions(args[0]));
} else if (args.length === 1 && args[0] === "--setup") {
  setup(join(root, "bin/pi-hand.mjs"));
} else if (args.length === 1 && args[0] === "--setup=herdr") {
  await setupHerdr();
} else if (args.length === 1 && args[0] === "--icon") {
  console.log(icon);
} else if (args.length === 1 && args[0] === "--update") {
  try {
    await selfUpdate(pkg.version);
  } catch (error) {
    console.error(
      "Update failed. Check pi-hand --version and use your original installer.",
    );
    if (InstallFailure.is(error)) {
      console.error(error.message);
    }
    process.exitCode = 1;
  }
} else if (args.includes("--help")) {
  console.log(help(args));
} else {
  const chosen = await settle();
  if (chosen && process.stdin.isTTY && process.stdout.isTTY) {
    await (chosen.wasm ? preview(chosen.pin) : interactive(chosen.pin));
  } else if (chosen) {
    console.error("pi-hand requires an interactive terminal.");
    process.exitCode = 1;
  }
}
// What the user typed, as options. Undefined if there is a mistake in it.
function said() {
  try {
    return words(process.argv.slice(2));
  } catch (error) {
    if (!Mistake.is(error)) {
      throw error;
    }
    // Bun would color all of it.
    process.stderr.write(`${mistake(error)}\n`);
    return undefined;
  }
}
// start.ts has already done this for bun start, from the user's own folder.
async function settle() {
  try {
    const flag = clientFlag(given ?? []);
    const chosen: Settled | undefined = checkoutLauncher
      ? { args: [...args] }
      : await prepare(args, { launch: process.cwd(), trust: ownTrust() });
    if (!chosen) {
      return undefined;
    }
    args.splice(0, args.length, ...chosen.args);
    keepToday = flag === false && chosen.wasm !== false;
    return { pin: chosen.pin, wasm: flag ?? chosen.wasm };
  } catch (error) {
    console.error(
      clean(error instanceof Error ? error.message : String(error)),
    );
    process.exitCode = 1;
    return undefined;
  }
}
async function preview(pin?: string) {
  try {
    await launchWasm(args, pin);
  } catch (error) {
    console.error(clean(String(error)));
    process.exitCode = 1;
  }
}
async function interactive(pin?: string) {
  const sandbox =
    args.length === 1 && args[0] === "--demo" ? await demo() : undefined;
  const pending: { recovery?: ReloadDraft } = {};
  try {
    const config: Options = sandbox?.config ?? options(args, pin);
    if (config.devReload && boot.reloadId) {
      pending.recovery = new ReloadDraft();
    }
    await runSessions(config, !!sandbox, pending);
  } catch (error) {
    console.error(clean(String(error)));
    process.exitCode = 1;
  } finally {
    if (pending.recovery?.text) {
      console.error(lostDraft);
    }
    await sandbox?.dispose();
  }
}

// A live reload goes on with what the user answered.
async function trusted({ args: checked, cwd }: Options) {
  const question =
    checkoutLauncher && boot.reloadId ? undefined : questionFor(checked, cwd);
  return !question || askTrust(question);
}

async function attempt(
  config: Options,
  sandbox: boolean,
  signedIn?: boolean,
  recovery?: ReloadDraft,
) {
  try {
    return await start(config, sandbox, signedIn, recovery);
  } catch (error) {
    if (
      !HandFlagConflict.is(error) ||
      sandbox ||
      config.args.includes("--no-extensions")
    ) {
      throw error;
    }
    if (!(await confirmIsolation(error))) {
      process.exitCode = 1;
      return "cancel" as const;
    }
    config.args.push("--no-extensions");
    return "retry" as const;
  }
}

async function runSessions(
  config: Options,
  sandbox: boolean,
  pending: { recovery?: ReloadDraft },
) {
  let signedIn: boolean | undefined;
  if (!sandbox && !(await trusted(config))) {
    return;
  }
  for (;;) {
    const result = await attempt(config, sandbox, signedIn, pending.recovery);
    if (result === "retry") {
      continue;
    }
    if (result === "cancel") {
      break;
    }
    repeatAnswer();

    if (result && "reconnect" in result) {
      pending.recovery = result.draft;
      config = options(result.reconnect);
      config.resumeId = result.id === "empty" ? undefined : result.id;
      boot.incoming = undefined;
      signedIn = undefined;
      continue;
    }
    if (pending.recovery?.text) {
      break;
    } // Warn in finally on pre-sync exit.
    pending.recovery = undefined;
    const provider = result;
    if (!provider) {
      break;
    }
    signedIn = signIn(config, provider);
  }
}
