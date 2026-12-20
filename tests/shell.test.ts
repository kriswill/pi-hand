import { selectShell } from "../tui/shell-selector.ts";
import { expect, test } from "bun:test";
import { fixture, state } from "./session-fixture.ts";
import { interruption } from "../tui/interruption.ts";

test("operator Bash preserves quoting, skips private history and never submits staged pictures", () => {
  const { submit, sent, session, editor, drafts } = fixture();
  session.ready = true;
  const history: Array<string> = [];
  editor.addToHistory = (text) => {
    history.push(text);
  };
  drafts.pictures.add(
    { type: "image", mimeType: "image/png", data: "AA==" },
    "staged.png",
  );
  submit(`!!  printf '%s' 'a b'`, true);
  expect(sent).toEqual([
    { type: "bash", command: `printf '%s' 'a b'`, excludeFromContext: true },
  ]);
  expect(drafts.pictures.count).toBe(1);
  expect(history).toEqual([]);
});
test("empty prefixes and busy sessions cannot execute commands or turn them into prompts", () => {
  const { submit, sent, session, client, editor } = fixture();
  session.ready = true;
  submit("!");
  submit("!!  ");
  client.run.started = 1;
  submit("!!pwd");
  expect(editor.getText()).toBe("!!pwd");
  expect(sent).toEqual([]);
});
test("only the matching Bash result releases input and session switches", () => {
  const { submit, sent, session, client, events, drafts, editor } = fixture();
  session.ready = true;
  submit("! pwd");
  expect(interruption("resume", client, drafts)).toBe("wait for shell");
  const failure = {
    type: "response",
    command: "bash",
    success: false,
    error: "fixture error",
  } as const;
  events.receive({ ...failure, id: "stale" });
  events.receive({
    type: "response",
    command: "abort_bash",
    success: true,
    id: "2",
  });
  submit("/new");
  submit("!!other");
  submit("next draft");
  expect(sent).toHaveLength(1);
  expect(editor.getText()).toBe("next draft");
  events.receive({ ...failure, id: "1" });
  expect(session.shell.running).toBe(false);
  submit("!pwd");
  expect(sent).toHaveLength(2);
});

test("completed Bash counts as session activity even without a user prompt", () => {
  const { submit, events, session } = fixture();
  session.ready = true;
  session.state = state.data;
  submit("!!pwd");
  events.receive({
    type: "response",
    command: "bash",
    id: "1",
    success: true,
    data: { output: "/test", exitCode: 0, cancelled: false, truncated: false },
  });
  expect(session.observedSession).toBe(state.data.sessionId);
});

test("manual compaction blocks shell execution without consuming the draft", () => {
  const { submit, events, session, editor, sent } = fixture();
  session.ready = true;
  events.receive({ type: "compaction_start", reason: "manual" });
  submit("!pwd");
  expect(editor.getText()).toBe("!pwd");
  expect(sent).toEqual([]);
});

test("a selected shell receives one script, while the editor remembers the original text", () => {
  const { submit, editor, session, sent } = fixture();
  session.ready = true;
  const history: Array<string> = [];
  editor.addToHistory = (text) => {
    history.push(text);
  };
  const text = `!sh: printf '%s' "$HOME"`;
  submit(text);
  expect(history).toEqual([text]);
  expect(sent).toEqual([
    {
      type: "bash",
      command: String.raw`exec sh -c 'printf '\''%s'\'' "$HOME"'`,
      excludeFromContext: false,
    },
  ]);
});

test("empty and unknown selectors never send a command or enter history", () => {
  const { submit, editor, session, sent } = fixture();
  session.ready = true;
  const history: Array<string> = [];
  editor.addToHistory = (text) => {
    history.push(text);
  };
  submit("!!zhs: echo private");
  submit("!pwsh: ");
  expect(sent).toEqual([]);
  expect(history).toEqual([]);
});

test("shell selection preserves paths and uses only supported interpreters", () => {
  for (const command of [
    String.raw`C:\Tools\my.exe`,
    "https://example.org",
    "printf x:y",
    "git status",
  ]) {
    expect(selectShell(command).command).toBe(command);
  }
  expect(selectShell("cmd: dir", false).error).toContain("Windows");
  expect(selectShell("cmd: dir", true).command).toBe(
    "MSYS2_ARG_CONV_EXCL='*' exec cmd.exe /d /s /c 'dir'",
  );
  expect(selectShell('cmd: echo "A&B %NAME%"', true).command).toContain(
    "echo %PI_HAND_DQ%A&B %NAME%%PI_HAND_DQ%",
  );
  expect(selectShell("bash: pwd", true).command).toBe("exec bash -c 'pwd'");
  for (const name of ["pwsh", "powershell"]) {
    expect(selectShell(`${name}: Get-Location`, false).command).toBe(
      `exec ${name} -NoProfile -NonInteractive -Command 'Get-Location'`,
    );
  }
  for (const name of ["bash", "sh", "zsh", "fish", "nu"]) {
    expect(selectShell(`${name}:echo ok`, false).command).toBe(
      `exec ${name} -c 'echo ok'`,
    );
  }
  expect(selectShell("Nushell: ls", false)).toEqual({
    command: "exec nu -c 'ls'",
    shell: "nushell",
  });
});

test.skipIf(process.platform === "win32")(
  "missing interpreter never runs the script in Bash",
  () => {
    const bash = Bun.which("bash");
    const { command } = selectShell("fish: echo WRONG; echo ALSO_WRONG");
    if (!bash || !command) {
      throw Error("expected a Bash invocation");
    }
    const child = Bun.spawnSync([bash, "-c", command], {
      env: { PATH: "/nonexistent" },
    });
    expect(child.exitCode).toBe(127);
    expect(child.stdout.toString()).toBe("");
  },
);

for (const prefix of ["!", "!!"]) {
  test(`${prefix} selector receipts reconcile against Pi's recorded script without erasing local notes`, () => {
    const { submit, client, session, events } = fixture();
    session.ready = true;
    submit(prefix + "sh: pwd");
    const data = {
      output: "/test",
      exitCode: 0,
      cancelled: false,
      truncated: false,
    };
    events.receive({
      type: "response",
      command: "bash",
      id: "1",
      success: true,
      data,
    });
    const stored = {
      role: "bashExecution",
      command: "exec sh -c 'pwd'",
      ...data,
      timestamp: 123,
      excludeFromContext: prefix === "!!",
    } as const;
    let resets = 0;
    const reset = () => {
      resets++;
    };
    client.run.reconcile([stored], false, reset);
    expect(resets).toBe(0);
    client.run.reconcile([{ ...stored, output: "changed" }], false, reset);
    expect(resets).toBe(1);
  });
}

test("only shared successful Bash receipts schedule coalesced context accounting", async () => {
  const { session, submit, events, sent } = fixture();
  session.ready = true;
  function finish(id: string) {
    events.receive({
      type: "response",
      command: "bash",
      id,
      success: true,
      data: {
        output: "result",
        exitCode: 7,
        cancelled: false,
        truncated: false,
      },
    });
  }
  submit("!!pwd");
  finish("1");
  await Bun.sleep(70);
  expect(sent).toHaveLength(1);
  submit("!pwd");
  finish("stale");
  await Bun.sleep(70);
  expect(sent).toHaveLength(2);
  finish("2");
  submit("!pwd");
  finish("3");
  await Bun.sleep(70);
  expect(sent.slice(3)).toEqual([{ type: "get_session_stats" }]);
});
