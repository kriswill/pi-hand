// The new client against a scripted Pi that misbehaves: see fake-pi.ts.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PhotonImage } from "@silvia-odwyer/photon-node";
import { isolatedEnv } from "../tui/platform.ts";
import { program } from "../dev/client-program.ts";
import { nativeTerminal, removeFolder } from "./wasm-terminal.ts";
import type { NativeTerminal } from "./wasm-terminal.ts";

type Session = NativeTerminal & {
  quit: (limit: number) => Promise<void>;
  log: () => string;
};
// Lists the ways to sign in, but only the first time.
const listOnce = `const fs = require("node:fs");
if (fs.readFileSync(process.env.FAKE_LOG, "utf8").includes("auth ")) {
  fs.appendFileSync(process.env.FAKE_LOG, "list " + process.pid + "\\n");
  setTimeout(() => {}, 60_000);
} else {
  console.log(JSON.stringify({ name: "Acme key", args: ["acme"] }));
}
`;
const picture = join(import.meta.dir, "assets/footer.png");
/** Noise, which no compression makes small. */
function noise(width: number, height: number) {
  const pixels = new Uint8Array(width * height * 4);
  let seed = 1;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    pixels[i] = i % 4 === 3 ? 255 : seed >>> 24;
  }
  const image = new PhotonImage(pixels, width, height);
  try {
    return Buffer.from(image.get_bytes());
  } finally {
    image.free();
  }
}
const large = noise(300, 300);
type Place = ReturnType<Session["images"]>["placed"][number];
async function placed(
  { images, screen }: Session,
  as: (place: Place) => boolean,
) {
  for (let i = 0; i < 100; i++) {
    const [place, ...more] = images().placed;
    if (place && as(place)) {
      assert.equal(more.length, 0);
      return place;
    }
    await Bun.sleep(50);
  }
  throw Error(`Not shown: ${JSON.stringify(images())}\n${screen()}`);
}
/** What came with the commands for pictures, in Base64. */
const sentTo = ({ raw }: Session) =>
  raw()
    .split("\u001b_G")
    .slice(1)
    .map((command) => command.split("\u001b\\")[0]?.split(";")[1] ?? "")
    .join("");
const modes: Record<string, (session: Session) => Promise<void>> = {
  async refuse({ keys, clear, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("No API key");
    await waitFor(/─\s*› hello/);
    clear();
    await waitFor("Ask anything");
    await quit(4000);
  },
  async handled({ keys, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("TOOK IT");
    await waitFor("? for shortcuts");
    await waitFor("Ask anything");
    await quit(4000);
  },
  async crash({ keys, clear, waitFor, screen, quit }) {
    keys("hello", "Enter");
    await waitFor("Pi stopped ·");
    await waitFor("Pi stopped: line one");
    assert.match(screen(), /Boom/);
    keys("kept", "Enter");
    await waitFor("kept");
    clear();
    await waitFor("kept", true);
    await quit(4000);
  },
  async malformed({ keys, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("Pi stopped ·");
    await quit(4000);
  },
  async flood({ keys, stop, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("AFTER FLOOD");
    // This Pi never settles.
    stop();
    await waitFor("Stopping…");
    await quit(4000);
  },
  async stubborn({ quit, log }) {
    const asked = performance.now();
    await quit(9000);
    // Pi gets three seconds to finish on its own.
    assert(performance.now() - asked > 2500);
    if (process.platform !== "win32") {
      assert.match(log(), /eof\nSIGTERM/);
    }
  },
  /** The second Ctrl+C is a signal: the terminal is the shell's again. */
  async "asked twice"({ leave, quit }) {
    leave();
    await Bun.sleep(700);
    await quit(9000);
  },
  /** Pi starts after the answer, and still hears what was said before. */
  async trust({ screen, quit }) {
    assert.match(screen(), /READY/u);
    await quit(4000);
  },
  /** Something that Pi has started holds its output open. */
  async "output kept"({ quit, log }) {
    try {
      await quit(2500);
    } finally {
      process.kill(Number(/^kept (\d+)$/m.exec(log())?.[1]));
    }
  },
  /** Then its end shows only in the process. */
  async "crash with output kept"({ keys, waitFor, quit, log }) {
    try {
      keys("hello", "Enter");
      await waitFor("Pi stopped: line one");
      await quit(2500);
    } finally {
      process.kill(Number(/^kept (\d+)$/m.exec(log())?.[1]));
    }
  },
  async signals({ keys, waitFor, pid, exit, raw, log }) {
    process.kill(pid, "SIGINT");
    keys("still here");
    await waitFor("still here");
    process.kill(pid, "SIGTERM");
    assert.notEqual(await exit(4000), undefined);
    assert.ok(
      raw().includes("\u001b[?1049l"),
      "the terminal is not given back",
    );
    await Bun.sleep(300);
    const pi = Number(/^pid (\d+)$/m.exec(log())?.[1]);
    assert.throws(() => process.kill(pi, 0), "Pi still runs");
  },
  async picture({ keys, waitFor, resize, quit }) {
    keys("look", "Enter");
    await waitFor("▀▀▀");
    await waitFor("[Image: it cannot be shown here]");
    resize(50, 24);
    await waitFor("▀▀▀");
    await quit(4000);
  },
  // A terminal with the Kitty graphics protocol gets the file itself.
  async kitty(session) {
    const { keys, waitFor, screen, resize, images, raw, quit } = session;
    /** Waits until the terminal shows the picture beside its rail. */
    async function shown(columns: number, whole: boolean) {
      for (let i = 0; i < 100; i++) {
        const [at] = images().placed;
        const rail = screen()
          .split("\n")
          .findIndex((row) => /^ ├─$/u.test(row));
        if (
          at?.columns === columns &&
          (at.height === 168) === whole &&
          rail === at.row
        ) {
          assert.equal(at.column, 4);
          assert.equal(images().placed.length, 1);
          return at;
        }
        await Bun.sleep(50);
      }
      throw Error(`Not shown: ${JSON.stringify(images())}\n${screen()}`);
    }
    keys("look", "Enter");
    await waitFor("[Image: it cannot be shown here]");
    // 640 pixels, as many as it has, in cells of 10.
    const { id, width } = await shown(64, true);
    assert.equal(width, 640);
    assert.ok(!screen().includes("▀"));
    assert.equal(sentTo(session), readFileSync(picture, "base64"));
    resize(50, 15);
    await shown(46, true);
    assert.deepEqual(
      images().known.map((image) => image.id),
      [id],
    );
    keys("\u001b[5~");
    await shown(46, false);
    // A list covers it.
    keys("/");
    await waitFor("/fork");
    assert.deepEqual(images().placed, []);
    keys("\u007f");
    await waitFor("/fork", true);
    await shown(46, false);
    await quit(4000);
    // While its screen is still there: elsewhere the pictures are not known.
    const gone = raw().lastIndexOf(`\u001b_Ga=d,d=I,i=${id},q=2\u001b\\`);
    assert.ok(gone > 0 && gone < raw().lastIndexOf("\u001b[?1049l"));
  },
  async "kitty without Pi"(session) {
    const { keys, waitFor, resize, log, quit } = session;
    keys("look", "Enter");
    await placed(session, ({ columns }) => columns === 64);
    process.kill(Number(/^pid (\d+)$/m.exec(log())?.[1]), "SIGKILL");
    await waitFor("Pi stopped");
    resize(50, 24);
    await placed(session, ({ columns }) => columns === 46);
    await quit(4000);
  },
  async "kitty stopped"(session) {
    const { keys, raw, pid, quit } = session;
    keys("look", "Enter");
    await placed(session, ({ columns }) => columns === 64);
    async function written(what: string, from: number) {
      for (let i = 0; i < 100 && !raw().includes(what, from); i++) {
        await Bun.sleep(50);
      }
      assert.ok(raw().includes(what, from), `No ${JSON.stringify(what)}`);
    }
    // Without a shell to return to it does not stop, but starts its screen again.
    let before = raw().length;
    process.kill(pid, "SIGTSTP");
    await written("\u001b[?1049h", before);
    await written("\u001b_Ga=p", raw().indexOf("\u001b[?1049h", before));
    await placed(session, ({ columns }) => columns === 64);
    // While it is stopped the terminal may drop the file.
    before = raw().length;
    process.kill(pid, "SIGSTOP");
    await Bun.sleep(700);
    process.kill(pid, "SIGCONT");
    await written("\u001b_Ga=t", before);
    await placed(session, ({ columns }) => columns === 64);
    await quit(4000);
  },
  /** Ten pixels wide and 4,000 high, of noise that cannot be made smaller. */
  async "kitty tall"(session) {
    session.keys("look", "Enter");
    const { row, rows, height } = await placed(session, () => true);
    assert.ok(row + rows <= 22, "over the prompt");
    // All of it takes 19 rows.
    assert.ok(Math.abs(height - (rows * 4000) / 19) <= 1);
    await session.quit(4000);
  },
  /** Sent in parts. What the terminal gets must still be the file. */
  async "kitty large"(session) {
    session.keys("look", "Enter");
    await placed(session, ({ width }) => width === 300);
    assert.equal(sentTo(session), large.toString("base64"));
    await session.quit(4000);
  },
  async login({ keys, waitFor, quit, log }) {
    keys("/login");
    await waitFor("/login ");
    keys("Enter");
    await waitFor("❯ Acme key");
    keys("Enter");
    await waitFor("PI SIGNS IN");
    keys("C-c");
    await waitFor("Sign-in cancelled or incomplete.");
    await waitFor("? for shortcuts");
    const pid = Number(/^auth (\d+)$/m.exec(log())?.[1]);
    assert.throws(() => process.kill(pid, 0), "sign-in still runs");
    // Now the list never comes. Quitting does not wait for it, or leave it behind.
    keys("/login");
    await waitFor("/login ");
    keys("Enter");
    await waitFor("Loading Pi providers");
    for (let i = 0; i < 100 && !log().includes("list "); i++) {
      await Bun.sleep(50);
    }
    keys("Escape");
    await waitFor("Loading Pi providers", true);
    await quit(2000);
    const list = Number(/^list (\d+)$/m.exec(log())?.[1]);
    assert.throws(() => process.kill(list, 0), "the list still loads");
  },
  async hung({ keys, stop, paste, waitFor, quit }) {
    // More than a pipe holds. Node on Windows reads about 12 KB of a paste in a second.
    const slow = process.platform === "win32" && client === "wasm-node";
    paste("x".repeat(slow ? 100_000 : 300_000));
    keys("Enter");
    // Beside other tests that takes longer still.
    await waitFor("Sending…", false, slow ? 120_000 : undefined);
    stop();
    await waitFor("Stopping…");
    await quit(9000);
  },
};
const question = (folder: string) =>
  JSON.stringify({
    folder,
    title: "Trust it?",
    text: "This folder",
    options: ["Yes", "Once", "No"],
  });
async function run(client: string, mode: string) {
  const home = await mkdtemp(join(tmpdir(), "hand-failure-"));
  const file = join(home, "log");
  const providers = join(home, "providers.js");
  writeFileSync(providers, listOnce);
  const kitty = mode.startsWith("kitty");
  const made = new Map([
    ["kitty tall", noise(10, 4000)],
    ["kitty large", large],
  ]).get(mode);
  const shownFile = made ? join(home, "picture.png") : picture;
  if (made) {
    writeFileSync(shownFile, made);
  }
  const terminal = await nativeTerminal(program(client), home, {
    ...isolatedEnv(home, home),
    LANG: "C.UTF-8",
    PI_HAND_PI: process.execPath,
    PI_HAND_PI_ENTRY: join(import.meta.dir, "fake-pi.ts"),
    PI_HAND_EXTENSION: "unused",
    PI_HAND_PROVIDERS: providers,
    FAKE_PI: kitty ? "picture" : mode,
    FAKE_PICTURE: shownFile,
    TERM_PROGRAM: kitty ? "ghostty" : "",
    FAKE_LOG: file,
    PI_HAND_ASK_TRUST: mode === "trust" ? question(home) : "",
  });
  const log = () => readFileSync(file, "utf8");
  async function quit(limit: number) {
    terminal.leave();
    const code = await terminal.exit(limit);
    assert.equal(code, 0, `${mode} did not quit:\n${terminal.screen()}`);
    for (const [, pid] of log().matchAll(/^pid (\d+)$/gm)) {
      assert.throws(
        () => process.kill(Number(pid), 0),
        `${mode} left Pi running`,
      );
    }
  }
  try {
    if (mode === "trust") {
      await terminal.waitFor("Trust it?");
      // Keys that come at once were typed for something else.
      await Bun.sleep(900);
      await terminal.press("2", "❯ 2. ");
      await terminal.press("Enter", "Trust it?", true);
    }
    if (mode !== "login") {
      await terminal.waitFor("READY");
    }
    // Before that, Enter keeps the prompt.
    await terminal.waitFor("? for shortcuts");
    await modes[mode]?.({ ...terminal, quit, log });
  } finally {
    await terminal.close();
    await removeFolder(home);
  }
}

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: wasm-failures.ts CLIENT");
}
const windows = process.platform === "win32";
// Windows has no such signals.
const posix = new Set([
  "asked twice",
  "output kept",
  "crash with output kept",
  "signals",
]);
const names = Object.keys(modes).filter(
  (mode) =>
    !(windows && posix.has(mode)) &&
    // Only the emulator in SCREEN_WASM knows pictures. The Windows console keeps these
    // commands from the terminal.
    (!mode.startsWith("kitty") || (process.env.SCREEN_WASM && !windows)),
);
const results = await Promise.allSettled(
  names.map((mode) => run(client, mode)),
);
const failed = results.flatMap((result, i) =>
  result.status === "rejected" ? [`${names[i]}: ${String(result.reason)}`] : [],
);
if (failed.length) {
  throw Error(failed.join("\n\n"));
}
console.log(`New client with a failing Pi: ${names.join(", ")} passed.`);
