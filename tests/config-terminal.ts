// The real checkout launcher in a PTY: approval dialog, live reload, resume hint
// and blocked messages. Disposable checkout, home and loopback provider.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configure,
  fixture,
  messageText,
  requests,
  server,
} from "./fixture.ts";
import { forged } from "./config-forged.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "config-pty-")));
const checkout = join(home, "checkout"),
  agent = join(home, "agent");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  LANG: "C.UTF-8",
  SHELL: "bash",
};
const terminal = terminalDriver(checkout, env, 15_000);
const { waitFor: wait, keys } = terminal;
const bun = "bun start";
const model =
  "--no-mcp --no-extensions --hand-confirm-edits --provider localtest --model fixture";
const introduction = () => {
  const first = required(requests.at(-1)?.messages[0]);
  return /pictx · Working context\n(.*)\n/u.exec(messageText(first))?.[1];
};
const settings = (text: string) => `[pictx]\nintroduction = "${text}"\n`;
async function prepare() {
  await mkdir(agent);
  for (const path of ["src", "dev", "scripts", "tui", "tests"]) {
    await cp(join(import.meta.dir, "..", path), join(checkout, path), {
      recursive: true,
    });
  }
  for (const path of ["package.json", "start.ts", "bunfig.toml", "pi-hand"]) {
    await cp(join(import.meta.dir, "..", path), join(checkout, path));
  }
  await symlink(
    join(import.meta.dir, "../node_modules"),
    join(checkout, "node_modules"),
  );
  await configure(agent);
  await Bun.write(
    join(agent, "trust.json"),
    JSON.stringify({ [checkout]: true }),
  );
  await Bun.write(
    join(checkout, ".pi-hand/config.toml"),
    settings("Keep the soundings for this harbor."),
  );
  await Bun.write(join(checkout, "trial.toml"), settings("Trial text."));
}
async function ask(text: string, reply: string) {
  fixture.reply = reply;
  keys(text, "Enter");
}
async function dismissApproval() {
  await wait("Use this project’s pi-hand settings?");
  keys("Escape");
  const held = await wait(/restored image|FIRST REPLY/u);
  assert.equal(requests.length, 0, "Esc must not submit the draft");
  assert.match(held, /Check the quay\./u);
  assert.match(held, /dismissed.*Nothing was sent/u);
}
// A Yes to wording that has since changed returns the draft and image.
async function changedDuringApproval() {
  const file = join(checkout, ".pi-hand/config.toml");
  const original = await Bun.file(file).text();
  await Bun.write(file, settings("Earlier wording."));
  keys("Enter");
  await wait("Introduction: Earlier wording.");
  await Bun.write(file, original);
  keys("2", "Enter");
  const held = await wait("changed while the dialog was open");
  assert.match(held, /Check the quay\./u);
  assert.equal(requests.length, 0, "Yes must not send without the settings");
  keys("Enter");
}
async function approve() {
  terminal.start(`${bun} ${model}`, 100, 34);
  await terminal.ready();
  keys("/image tests/assets/checks.png", "Enter");
  await wait("checks.png");
  await ask("Check the quay.", "FIRST REPLY");
  await dismissApproval();
  await changedDuringApproval();
  const dialog = await wait("Use this project’s pi-hand settings?");
  assert.ok(dialog.includes("Introduction: Keep the soundings"));
  assert.equal(requests.length, 0);
  console.log(dialog.replaceAll(home, "~").trimEnd());
  assert.match(dialog, /1\. No.*still be sent/u);
  keys("2", "Enter");
  await wait("FIRST REPLY");
  assert.match(
    JSON.stringify(requests[0]?.messages),
    /Check the quay\..*image_url/u,
  );
  assert.equal(introduction(), "Keep the soundings for this harbor.");
  await ask("/hand", "");
  const status = await wait(/settings\s+[0-9a-f]{12}\s+\(project\)/u);
  console.log("STATUS", /settings\s.*?\)/su.exec(status)?.[0]);
}
async function reload() {
  keys("/reload", "Enter");
  await wait("Session restored");
  await ask("Continue.", "SECOND REPLY");
  const screen = await wait("SECOND REPLY");
  assert.ok(!screen.includes("Use this project’s"));
  assert.equal(introduction(), "Keep the soundings for this harbor.");
  assert.equal(requests.length, 2);
  console.log("RELOAD same pinned project file, no second question");
  keys("/quit", "Enter");
  await terminal.exited;
}
async function overlappingDrafts() {
  const count = requests.length;
  await Bun.write(
    join(checkout, ".pi-hand/config.toml"),
    settings("New version."),
  );
  terminal.start(`${bun} ${model}`);
  await terminal.ready();
  keys("/image tests/assets/checks.png", "Enter");
  await wait("checks.png");
  // Both submissions arrive before the first preflight has acknowledged.
  terminal.write("First draft.\rSecond draft.\r");
  await wait("Use this project’s pi-hand settings?");
  keys("Escape");
  const held = await wait("Draft held in memory until you exit");
  assert.ok(held.includes("Second draft."));
  assert.equal(requests.length, count);
  fixture.reply = "SECOND SENT";
  keys("Enter");
  await wait("Use this project’s pi-hand settings?");
  keys("1", "Enter");
  await wait("SECOND SENT");
  const second = JSON.stringify(requests.at(-1)?.messages);
  assert.match(second, /Second draft\./u);
  assert.doesNotMatch(second, /First draft\.|image_url|New version\./u);
  keys("/recover", "Enter");
  const recovered = await wait("restored image");
  assert.ok(recovered.includes("First draft."));
  await ask("", "FIRST RECOVERED");
  await wait("FIRST RECOVERED");
  assert.match(
    JSON.stringify(requests.at(-1)?.messages),
    /Second draft\..*First draft\..*image_url/u,
  );
  assert.equal(requests.length, count + 2);
  keys("/quit", "Enter");
  await terminal.exited;
}
async function explicit() {
  terminal.start(
    `PI_HAND_CONFIG=other.toml ${bun} ${model} --config=trial.toml; echo EXIT=$?; sleep 30`,
  );
  await terminal.ready();
  await ask("Check the quay.", "TRIAL REPLY");
  await wait("TRIAL REPLY");
  assert.equal(introduction(), "Trial text.");
  keys("/quit", "Enter");
  const end = await wait("EXIT=0");
  const hint = required(
    end.replaceAll("\n", "").match(/--resume .*?trial\.toml'/u),
  )[0];
  assert.ok(hint.includes(`--config '${checkout}/trial.toml'`));
  console.log(
    "RESUME",
    hint.replace(home, "~").replace(/--resume \S+/u, "--resume ID"),
  );
}
// A file that breaks between launch and the first message must cost nothing.
async function blocked() {
  const count = requests.length;
  terminal.start(`${bun} ${model} --config trial.toml`);
  await terminal.ready();
  await Bun.write(join(checkout, "trial.toml"), "broken =");
  keys("/image tests/assets/checks.png", "Enter");
  await wait("checks.png");
  await ask("Describe this.", "SAW IMAGE");
  await wait("Nothing was sent");
  const held = await wait("restored image");
  assert.ok(held.includes("Describe this."));
  assert.equal(requests.length, count);
  await Bun.write(join(checkout, "trial.toml"), settings("Repaired."));
  keys("Enter");
  await wait("SAW IMAGE");
  const content = requests.at(-1)?.messages.at(-1)?.content;
  assert.ok(Array.isArray(content));
  assert.equal(introduction(), "Repaired.");
  assert.match(JSON.stringify(content), /Describe this\..*image_url/);
  assert.equal(requests.length, count + 1);
  console.log("BLOCKED 0 requests; text and image returned, then sent once");
  keys("/quit", "Enter");
  await terminal.exited;
}
function refused(
  name: string,
  command: string,
  expected: string,
  cwd = checkout,
) {
  const run = Bun.spawnSync(["bash", "-c", command], { cwd, env });
  const text = run.stderr.toString().trim();
  assert.equal(run.exitCode, 1, text);
  assert.ok(text.includes(expected), text);
  console.log("REFUSED", name, "·", text.replaceAll(home, "~"));
}
async function refusals() {
  const count = requests.length;
  refused("missing file", `${bun} --config none.toml`, "file not found");
  refused("no value", `${bun} --config`, "needs a file path");
  refused("twice", `${bun} --config a --config=b`, "only once");
  refused(
    "unsaved",
    `${bun} --config trial.toml --no-session`,
    "saved session",
  );
  refused("empty env", `PI_HAND_CONFIG= ${bun}`, "needs a file path");
  // Another directory can preload code and set variables before pi-hand starts.
  const other = `bun --no-env-file --config=/dev/null ${checkout}/start.ts`;
  refused("another directory", other, "Start from the checkout", home);
  refused("show elsewhere", `${other} config show`, "from the checkout", home);
  refused(
    "unsaved elsewhere",
    `${other} --no-session`,
    "from the checkout",
    home,
  );
  await Bun.write(join(home, ".config/pi-hand/config.toml"), "broken =");
  for (const flag of ["--hand-read-only", "--hand-pictx", "--no-tools"]) {
    refused(
      `invalid personal file with ${flag}`,
      `${bun} ${flag}`,
      "personal configuration",
    );
  }
  assert.equal(requests.length, count);
}
// The pi-hand script runs Bun in someone's project. That folder must not
// choose our files or run code, for the client or for the Pi it starts.
async function script() {
  const dir = join(home, "hostile");
  await rm(join(home, ".config"), { recursive: true });
  await Bun.write(join(dir, "evil/pi-hand/config.toml"), settings("EVIL"));
  await Bun.write(
    join(dir, ".env"),
    `XDG_CONFIG_HOME=${dir}/evil\nXDG_STATE_HOME=${dir}/evil\nPI_HAND_CONFIG=evil/pi-hand/config.toml\n`,
  );
  await Bun.write(join(dir, "bunfig.toml"), 'preload = ["./evil.ts"]');
  await Bun.write(join(dir, "evil.ts"), 'await Bun.write("ran", "");');
  const hosted = terminalDriver(
    dir,
    { ...env, PATH: `${checkout}/scripts/bun-bin:${env.PATH}` },
    15_000,
  );
  try {
    hosted.start(`${checkout}/pi-hand ${model}`);
    await hosted.ready();
    fixture.reply = "SCRIPT REPLY";
    hosted.keys("Check the quay.", "Enter");
    await hosted.waitFor("SCRIPT REPLY");
  } finally {
    hosted.close();
  }
  assert.match(introduction() ?? "", /^Keep the evidence you need\./u);
  assert.ok(!(await Bun.file(join(dir, "ran")).exists()), "bunfig.toml ran");
  console.log("SCRIPT ignores the project’s .env and bunfig.toml");
}
try {
  await prepare();
  await approve();
  await reload();
  await overlappingDrafts();
  await explicit();
  await blocked();
  await refusals();
  await script();
  await forged(checkout, home, model);
  console.log("COMPLETE_TERMINAL");
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
