import { test, expect } from "bun:test";
import { highlightCode, initTheme } from "@earendil-works/pi-coding-agent";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { monochrome } from "../tui/activity.ts";
import { tangerine } from "../tui/highlight.ts";
import { shellLayout } from "../tui/shell-layout.ts";
import { shellResult } from "../tui/shell.ts";
import { shellInk } from "../tui/shell-prompt.ts";
import { syntaxLines } from "../tui/syntax.ts";
import { Conversation, paint } from "../tui/view.ts";
import { setPalette } from "../tui/view-style.ts";
import { required } from "./required.ts";

const python = 'print("Hello 🌍", 42)';
const bash = 'echo "$HOME"';
const command = `python3 - <<'PY'\n${python}\nPY\n${bash}`;
function theme(light: boolean) {
  initTheme(light ? "light" : "dark");
  setPalette(light, tangerine);
}

test("command styling preserves source, including incomplete fences, Unicode and shell quoting", () => {
  theme(false);
  for (const source of [
    command,
    `python - <<EOF\n${python}`,
    `python3 -c '${python}'`,
    "cat <<'PY'\n$x && echo '<&>'\nPY",
    "\n\n",
    "echo hi\n\n# comment\n",
  ]) {
    const lines = syntaxLines(source, "bash");
    expect(lines.map(plain).join("\n")).toBe(source);
    if (monochrome) {
      expect(lines.join("\n")).toBe(source);
    }
  }
  const large = 'echo "hi"\n'.repeat(2000);
  expect(syntaxLines(large, "bash").join("\n")).toBe(large);
});

test.skipIf(monochrome)(
  "shell fences and inline commands switch grammars only for simple Python bodies",
  () => {
    theme(false);
    const styled = required(highlightCode(python, "python")[0]);
    expect(styled).not.toBe(python);
    for (const lang of ["bash", "sh", "shell", "BASH title=test"]) {
      const lines = syntaxLines(command, lang);
      expect(lines[1]).toBe(styled);
      expect(lines[3]).toBe(highlightCode(bash, "bash")[0]);
      expect(syntaxLines(`python -c '${python}'`, lang)[0]).toContain(styled);
    }
    for (const other of [
      `cat <<'PY'\n${python}\nPY`,
      `python3 <<'PY'\n${python}\nPYY`,
    ]) {
      expect(syntaxLines(other, "bash").slice(1)).toEqual(
        highlightCode(other, "bash").slice(1),
      );
    }
  },
);

test.skipIf(monochrome)(
  "expanded commands, streamed and settled fences repaint with the theme and keep output muted",
  () => {
    theme(false);
    const chat = new Conversation(() => {});
    chat.tool("1", "bash", { command, description: "Example" });
    expect(plain(chat.render(90).join("\n"))).not.toContain(python);
    chat.toggle();
    const fence = "```shell\n" + command + "\n```";
    chat.delta(fence);
    const styled = required(highlightCode(python, "python")[0]);
    const running = chat.render(90).join("\n");
    expect(running).toContain(paint("accent", "$ "));
    expect(running).toContain("Running…");
    expect(running.split(styled)).toHaveLength(3);
    chat.endDelta();
    chat.prose(fence);
    chat.result("1", python, false);
    const dark = chat.render(90).join("\n");
    expect(dark.split(styled)).toHaveLength(3);
    expect(dark).toContain(paint("muted", python));
    for (const width of [12, 23, 40, 80]) {
      expect(
        chat.render(width).every((row) => visibleWidth(row) <= width),
      ).toBe(true);
    }
    try {
      theme(true);
      const light = chat.render(90).join("\n");
      expect(plain(light)).toBe(plain(dark));
      expect(light).not.toContain(styled);
      expect(
        light.split(required(highlightCode(python, "python")[0])),
      ).toHaveLength(3);
    } finally {
      theme(false);
    }
  },
);

test("operator prefixes keep their meaning, output is plain and explicit non-Bash selectors stay opaque", () => {
  theme(false);
  const chat = new Conversation(() => {});
  chat.toggle();
  for (const source of [bash, "pwsh: Write-Host 'value'"]) {
    shellResult(chat, {
      command: source,
      output: "result",
      exitCode: 0,
      cancelled: false,
      truncated: false,
      excludeFromContext: true,
    });
  }
  const rows = chat.render(90).join("\n");
  expect(plain(rows)).toContain("!! " + bash);
  expect(rows).toContain(paint("success", "!! "));
  expect(rows).toContain(shellInk("pwsh: Write-Host 'value'"));
  expect(plain(rows)).toMatch(/\n │ {2}result/u);
  expect(rows).toContain(paint("muted", "result"));
  if (!monochrome) {
    expect(rows).toContain(required(highlightCode(bash, "bash")[0]));
  }
});

test("a truncated command result says so, folded or open", () => {
  theme(false);
  const chat = new Conversation(() => {});
  shellResult(chat, {
    command: "seq 3000",
    output: Array.from({ length: 2000 }, (_, i) => `${i + 1001}\n`).join(""),
    exitCode: 0,
    cancelled: false,
    truncated: true,
    fullOutputPath: "/tmp/all.log",
    excludeFromContext: false,
  });
  const shown = () => chat.render(90).map(plain).join("\n");
  expect(shown()).toContain(
    " │  … 2000 lines · click to show\n │  Output truncated · /tmp/all.log\n ╰─ exit 0",
  );
  chat.toggle();
  expect(shown()).toContain(
    " │  3000\n │  Output truncated · /tmp/all.log\n ╰─ exit 0",
  );
});

test("external command, subcommand and ID stay distinct from literal escaped output", () => {
  theme(false);
  const chat = new Conversation(() => {});
  const output = String.raw`["\u001b[38;2;105;173;208mfor\u001b[39m"]`;
  chat.tool("1", "bash", { command: "pictx inspect 1a790058" });
  chat.result("1", output, false);
  chat.toggle();
  const frame = chat.render(100).join("\n");
  expect(plain(frame)).toContain("$ pictx inspect 1a790058");
  expect(frame).toContain(paint("muted", output));
  for (const [name, verb] of [
    ["pictx", "inspect"],
    ["git", "status"],
    ["bun", "run"],
  ] as const) {
    const row = required(syntaxLines(`${name} ${verb} example`, "bash")[0]);
    expect(row).toContain(paint("executable", name));
    expect(row).toContain(paint("subcommand", verb));
  }
});

test.skipIf(monochrome)(
  "Bun and Node eval and heredoc bodies use their own grammars",
  () => {
    theme(false);
    for (const [tool, language] of [
      ["bun", "typescript"],
      ["node", "javascript"],
    ] as const) {
      const code = "const answer = 42; console.log(answer)";
      const styled = required(highlightCode(code, language)[0]);
      const header = tool === "bun" ? "bun run -" : "node";
      const source = `${header} <<'JS'\n${code}\nJS\n${bash}`;
      const rows = syntaxLines(source, "bash");
      expect(rows[1]).toBe(styled);
      expect(rows.map(plain).join("\n")).toBe(source);
      expect(syntaxLines(`${tool} -e '${code}'`, "shell")[0]).toContain(styled);
    }
  },
);

test("semicolon breaks align one command chain above a single output block", () => {
  theme(false);
  const source =
    "bun run lint:strict; bun run test 2>&1 | tail -8;git diff --check;";
  const chat = new Conversation(() => {});
  chat.tool("1", "bash", { command: source });
  chat.result("1", "passed", false);
  chat.toggle();
  expect(chat.render(90).slice(2).map(plain)).toEqual([
    " │  $ bun run lint:strict;",
    " │    bun run test 2>&1 | tail -8;",
    " │    git diff --check;",
    " │  " + "─".repeat(24),
    " │  passed",
  ]);
  expect(syntaxLines(source, "bash").map(plain)).toEqual([source]);
  const original = {
    command: source,
    output: "ok",
    exitCode: 0,
    cancelled: false,
    truncated: false,
    excludeFromContext: true,
  };
  shellResult(chat, original);
  expect(chat.render(90).map(plain).join("\n")).toContain(
    " ╭─ !! bun run lint:strict;\n │     bun run test 2>&1 | tail -8;\n │     git diff --check;",
  );
  expect(original.command).toBe(source);
});

test("Bash layout leaves literal and nested semicolons intact", () => {
  for (const source of [
    `printf '%s; %s' a b`,
    `echo "a;b"`,
    String.raw`echo a\;b`,
    `echo ok # ignored; echo hidden`,
    `echo done; # still a comment`,
    `for ((i=0; i<3; i++)); do echo "$i"; done`,
    `case "$x" in a) echo ok;; esac`,
    `echo $(echo foo;echo bar)`,
    `echo "first\nnext; still quoted"`,
    `python -c 'x = 1; print(x)'`,
    `echo first;\necho second`,
  ]) {
    expect(shellLayout(source)).toBe(source);
  }
  const script = `python3 - <<'PY'\nx = 1; print(x)\nPY`;
  expect(shellLayout(`${script}\necho 'a;b'; echo done`)).toBe(
    `${script}\necho 'a;b';\necho done`,
  );
  expect(shellLayout(`echo "a;b"; echo c # d; e`)).toBe(
    `echo "a;b";\necho c # d; e`,
  );
});

test.skipIf(monochrome)(
  "literal command-like lines retain Bash colors in heredocs and multiline quotes",
  () => {
    theme(false);
    const literal = `python -c 'print(42)'`;
    for (const source of [
      `cat <<EOF\n${literal}\nEOF`,
      `cat <<-'TXT'\n\t${literal}\n\tTXT`,
      `echo "message\n${literal}\nend"`,
      `echo 'message\nnode -e "console.log(42)"\nend'`,
      `echo \\` + `\n${literal}`,
      `cat <<END\n${literal}`,
    ]) {
      expect(syntaxLines(source, "bash")[1]).toBe(
        highlightCode(source, "bash")[1],
      );
    }
    const script = `cat <<'EOF'\n${literal}\nEOF\n${literal}`;
    expect(syntaxLines(script, "bash")[3]).toContain(
      required(highlightCode("print(42)", "python")[0]),
    );
  },
);

test("existing and inserted command breaks align after both tool and private prefixes", () => {
  theme(false);
  const source = "echo a;\necho b; echo c";
  const chat = new Conversation(() => {});
  chat.tool("1", "bash", { command: source });
  chat.toggle();
  expect(chat.render(80).map(plain).slice(2, 5)).toEqual([
    " │  $ echo a;",
    " │    echo b;",
    " │    echo c",
  ]);
  for (const selector of ["", "bash: "]) {
    shellResult(chat, {
      command: selector + source,
      output: "ok",
      exitCode: 0,
      cancelled: false,
      truncated: false,
      excludeFromContext: true,
    });
    expect(chat.render(80).map(plain).join("\n")).toContain(
      ` ╭─ !! ${selector}echo a;\n │     echo b;\n │     echo c`,
    );
  }
});

test("tool command, result and Markdown inputs cannot replay source SGR", () => {
  theme(false);
  const chat = new Conversation(() => {});
  const sgr = "\u001b[38;2;1;2;3m";
  const code = `echo '${sgr}hello\u001b[0m'`;
  chat.tool("1", "bash", { command: code });
  chat.result("1", code, false);
  chat.toggle();
  chat.prose("```bash\n" + code + "\n```");
  const frame = chat.render(90).join("\n");
  expect(frame).not.toContain(sgr);
  expect(plain(frame).split("echo 'hello'")).toHaveLength(4);
});

test("long streaming fences survive resize and cross the highlighting limit without losing text", () => {
  theme(false);
  const chat = new Conversation(() => {});
  chat.delta("```python\n# start\n" + "# " + "x".repeat(15_900) + "\n");
  for (const width of [80, 36, 100]) {
    chat.delta("print(42)\n");
    const rows = chat.render(width);
    expect(rows.every((row) => visibleWidth(row) <= width)).toBe(true);
    expect(plain(rows.join("\n"))).toContain("# start");
  }
  chat.delta("# " + "y".repeat(600) + "\nprint('end')\n```");
  const rows = chat.render(72).map(plain).join("\n");
  expect(rows.split("print(42)")).toHaveLength(4);
  expect(rows).toContain("print('end')");
});
