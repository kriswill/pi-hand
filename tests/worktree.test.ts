import { test, expect } from "bun:test";
import { join, resolve } from "node:path";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  existsSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { originatingSpace } from "../scripts/worktree-config.ts";

const unix = test.skipIf(process.platform === "win32");
function sandbox() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand tree ")));
  const root = join(home, "sample"),
    trees = join(home, "linked trees");
  mkdirSync(root);
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: `${home}:${process.env.PATH}`,
    HC_TERMINAL_ID: "t1",
    GIT_CONFIG_NOSYSTEM: "1",
    PI_OFFLINE: "1",
  };
  function run(cwd: string, args: Array<string>, ok = true) {
    const child = Bun.spawnSync(args, { cwd, env });
    if ((child.exitCode === 0) !== ok) {
      throw Error(
        `${args.join(" ")}: ${child.exitCode} ${child.stderr.toString()}`,
      );
    }
    return child.stdout.toString();
  }
  const git = (...args: Array<string>) => run(root, ["git", ...args]);
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, ".gitignore"), "node_modules/\n.env\n");
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "sample",
      scripts: { start: "pwd", postinstall: "touch unwanted" },
    }),
  );
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "synthetic",
  );
  const tool = resolve(import.meta.dir, "../scripts/worktree.ts");
  const cli = (cwd: string, args: Array<string>, ok = true) =>
    run(cwd, [process.execPath, "--no-env-file", tool, ...args], ok);
  const config = (extra = "") =>
    writeFileSync(
      join(root, ".env"),
      `PI_HAND_WORKTREE_DIR="${trees}"\n${extra}`,
    );
  return {
    home,
    root,
    trees,
    env,
    git,
    cli,
    config,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}
unix(
  "provision from HEAD, start in place and refuse dirty, ignored, locked or current worktrees",
  () => {
    const { root, home, cli, git, cleanup } = sandbox();
    try {
      const path = join(home, "wt/sample/feat-one");
      expect(cli(root, ["feat/one", "--start"])).toContain(path + "\n");
      expect(existsSync(join(path, "unwanted"))).toBe(false);
      expect(cli(root, ["list"])).toContain("[feat/one]");
      for (const name of ["../x", "feat-one", "--bad", "x;pwd", "main"]) {
        cli(root, [name], false);
      }
      const remove = ["remove", "feat/one"];
      cli(path, remove, false);
      git("config", "status.showUntrackedFiles", "no");
      for (const name of [".env", "untracked"]) {
        const file = join(path, name);
        writeFileSync(file, "keep");
        cli(root, remove, false);
        expect(readFileSync(file, "utf8")).toBe("keep");
        rmSync(file);
      }
      for (const flag of ["assume-unchanged", "skip-worktree"]) {
        git("-C", path, "update-index", `--${flag}`, "package.json");
        cli(root, remove, false);
        git("-C", path, "update-index", `--no-${flag}`, "package.json");
      }
      git("worktree", "lock", path);
      cli(root, remove, false);
      git("worktree", "unlock", path);
      cli(root, remove);
      expect(existsSync(path)).toBe(false);
      expect(git("branch", "--list", "feat/one")).toContain("feat/one");
    } finally {
      cleanup();
    }
  },
);
unix(
  "custom creator gets literal argv, linked branches use the primary .env and reject unregistered results",
  () => {
    const { root, home, trees, cli, config, cleanup } = sandbox();
    try {
      const hook = join(home, "create here");
      config(`PI_HAND_WORKTREE_COMMAND="${hook}"\nUNRELATED_SETTING=private\n`);
      writeFileSync(
        hook,
        `#!/bin/sh
set -eu
test "$#" = 3
test -z "\${UNRELATED_SETTING-}"
exec git worktree add -b "$1" -- "$2" "$3"
`,
        { mode: 0o755 },
      );
      cli(root, ["one"]);
      const one = join(trees, "one");
      expect(existsSync(join(one, ".env"))).toBe(false);
      writeFileSync(join(one, ".env"), "PI_HAND_WORKTREE_COMMAND=/missing");
      cli(one, ["two"]);
      expect(existsSync(join(trees, "two/.git"))).toBe(true);
      writeFileSync(hook, "#!/bin/sh\nexit 0\n");
      cli(root, ["three"], false);
    } finally {
      cleanup();
    }
  },
);
unix("tracked or symlinked settings never supply an executable", () => {
  const { root, home, cli, config, git, cleanup } = sandbox();
  try {
    config();
    git("add", "-f", ".env");
    cli(root, ["tracked"], false);
    git("reset", "--", ".env");
    rmSync(join(root, ".env"));
    symlinkSync(join(home, "absent"), join(root, ".env"));
    cli(root, ["link"], false);
  } finally {
    cleanup();
  }
});
const space = { id: "home", tabs: [{ terminals: [{ terminal: "t1" }] }] };
test("Herdr never guesses the selected, ambiguous or remote space", () => {
  for (const spaces of [
    [],
    [space, space],
    [{ ...space, machine: "elsewhere" }],
  ]) {
    expect(() => originatingSpace({ spaces }, "t1")).toThrow();
  }
});
unix(
  "Herdr opens a background tab in the calling terminal's space only after installation",
  () => {
    const { root, home, trees, cli, config, cleanup } = sandbox();
    try {
      config("PI_HAND_WORKTREE_LAUNCH=herdr");
      const layout = JSON.stringify({
        spaces: [{ id: "other", active: true, tabs: [] }, space],
      });
      writeFileSync(
        join(home, "herdr-app"),
        `#!/bin/sh\nset -eu\nif [ "$1" = ls ]; then echo '${layout}'; exit; fi\ntest "$1" = do && test "$2" = tab.new\ntest -d "$HOME/linked trees/feat-test/node_modules"\nprintf %s "$3" > "$HOME/opened"\n`,
        { mode: 0o755 },
      );
      cli(root, ["feat/test", "--start"]);
      const tab: unknown = JSON.parse(
        readFileSync(join(home, "opened"), "utf8"),
      );
      expect(tab).toEqual({
        space: "home",
        folder: join(trees, "feat-test"),
        name: "feat/test",
        focus: false,
        argv: [process.execPath, "start"],
      });
    } finally {
      cleanup();
    }
  },
);
unix(
  "repository selectors cannot redirect ignored-file checks or enable tracked creators",
  () => {
    const { root, home, env, cli, git, cleanup } = sandbox();
    try {
      cli(root, ["one"]);
      const saved = join(home, "wt/sample/one/.env");
      writeFileSync(saved, "keep");
      env.GIT_WORK_TREE = root;
      cli(root, ["remove", "one"], false);
      expect(readFileSync(saved, "utf8")).toBe("keep");
      delete env.GIT_WORK_TREE;
      const hook = join(home, "hook");
      writeFileSync(hook, '#!/bin/sh\ntouch "$HOME/executed"\n', {
        mode: 0o755,
      });
      writeFileSync(join(root, ".env"), `PI_HAND_WORKTREE_COMMAND=${hook}`);
      git("add", "-f", ".env");
      env.GIT_INDEX_FILE = join(home, "alternate-index");
      git("read-tree", "--empty");
      cli(root, ["two"], false);
      expect(existsSync(join(home, "executed"))).toBe(false);
    } finally {
      cleanup();
    }
  },
);
unix("a rejected nested destination leaves no directories", () => {
  const { root, home, cli, cleanup } = sandbox();
  try {
    const link = join(home, "alias");
    symlinkSync(root, link);
    writeFileSync(
      join(root, ".env"),
      `PI_HAND_WORKTREE_DIR=${link}/new/nested`,
    );
    cli(root, ["one"], false);
    expect(existsSync(join(root, "new"))).toBe(false);
  } finally {
    cleanup();
  }
});
