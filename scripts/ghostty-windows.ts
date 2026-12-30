// Ghostty's library for blood/blootty on Windows, from source: nixpkgs has it only for Linux
// and macOS. Needs no compiler but the Zig that it downloads. Writes ghostty-vt.dll, and in
// blood/blootty/vendor/lib what a program needs to link it.
//   bun scripts/ghostty-windows.ts FOLDER
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

// The commit that nixpkgs builds in devenv.nix, and the Zig that this one asks for.
const commit = "88b4cd047fa627cdca6781bc7e7dc8b75a2cecb9";
const zig = "zig-x86_64-windows-0.15.2";
const sources = [
  {
    urls: [`https://codeload.github.com/ghostty-org/ghostty/tar.gz/${commit}`],
    sha256: "bf9493a0565e6bbdb33fdb70aa949a848ff634af962bbeaa453a41cfa5a9aaa6",
    file: "ghostty.tar.gz",
  },
  {
    // Mirrors from https://ziglang.org/download/community-mirrors.txt. That site is slow, and
    // asks machines to go there first. The sum says whether it is the right file.
    urls: [
      `https://zig.squirl.dev/${zig}.zip`,
      `https://zig.linus.dev/zig/${zig}.zip`,
      `https://pkg.earth/zig/${zig}.zip`,
      `https://ziglang.org/download/0.15.2/${zig}.zip`,
    ],
    sha256: "3a0ed1e8799a2f8ce2a6e6290a9ff22e6906f8227865911fb7ddedc3cc14cb0c",
    file: "zig.zip",
  },
];

/** What it said, and whether it went well. */
async function run(command: Array<string>, cwd: string) {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: join(cwd, "../cache") },
    stdout: "ignore",
    stderr: "pipe",
  });
  const said = await new Response(child.stderr).text();
  return { said, ok: (await child.exited) === 0 };
}
async function must(command: Array<string>, cwd: string) {
  const { said, ok } = await run(command, cwd);
  if (!ok) {
    throw Error(`${command.join(" ")}\n${said}`);
  }
}
async function download(url: string) {
  const answer = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!answer.ok) {
    throw Error(`${url}: ${answer.status}`);
  }
  return new Uint8Array(await answer.arrayBuffer());
}
/** From the first that has it. */
async function source({ urls, sha256 }: (typeof sources)[number]) {
  const errors: Array<string> = [];
  for (const url of urls) {
    try {
      const bytes = await download(url);
      const sum = createHash("sha256").update(bytes).digest("hex");
      if (sum === sha256) {
        return bytes;
      }
      errors.push(`${url}: expected ${sha256}, got ${sum}`);
    } catch (error) {
      errors.push(String(error));
    }
  }
  throw Error(errors.join("\n"));
}
async function unpack(wanted: (typeof sources)[number], work: string) {
  writeFileSync(join(work, wanted.file), await source(wanted));
  // The one in System32 reads zip files too, unlike that of Git.
  const tar = join(process.env.SystemRoot ?? "", "System32/tar.exe");
  await must([tar, "-xf", wanted.file], work);
}

/**
 * Builds it. Zig cannot always connect on Windows, so what it cannot fetch is fetched here.
 * It takes only a package with the hash that Ghostty's source names.
 */
async function build(work: string, tree: string) {
  const compiler = join(work, zig, "zig.exe");
  // Zig brings its own C library for this target, so it asks for no other.
  const command = [
    compiler,
    "build",
    "-Dtarget=x86_64-windows-gnu",
    "-Dcpu=baseline",
    "-Doptimize=ReleaseFast",
    "-Dapp-runtime=none",
    "-Demit-lib-vt=true",
    "-Dsimd=false",
    "-Dlib-version-string=0.1.0",
  ];
  const had = new Set<string>();
  for (;;) {
    const { said, ok } = await run(command, tree);
    if (ok) {
      return;
    }
    const missing = said
      .split("unable to connect to server")
      .slice(1)
      .flatMap((part) => /\.url = "(https:[^"]+)"/u.exec(part)?.[1] ?? [])
      .filter((url) => !had.has(url));
    if (!missing.length) {
      throw Error(said);
    }
    await Promise.all(
      missing.map(async (url) => {
        had.add(url);
        writeFileSync(join(work, basename(url)), await download(url));
      }),
    );
    for (const url of missing) {
      await must([compiler, "fetch", join(work, basename(url))], tree);
    }
  }
}

const [folder] = process.argv.slice(2);
if (process.platform !== "win32" || !folder) {
  throw Error("On Windows: bun scripts/ghostty-windows.ts FOLDER");
}
const out = resolve(folder);
const work = mkdtempSync(join(tmpdir(), "ghostty-"));
try {
  await Promise.all(sources.map((wanted) => unpack(wanted, work)));
  const tree = join(work, `ghostty-${commit}`);
  await build(work, tree);
  const vendor = join(import.meta.dir, "../blood/blootty/vendor/lib");
  mkdirSync(out, { recursive: true });
  mkdirSync(vendor, { recursive: true });
  const dll = "ghostty-vt.dll";
  const library = "ghostty-vt.lib";
  copyFileSync(join(tree, "zig-out/bin", dll), join(out, dll));
  copyFileSync(join(tree, "zig-out/lib", library), join(vendor, library));
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 10 });
}
