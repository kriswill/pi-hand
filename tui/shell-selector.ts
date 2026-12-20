// Keep the operator's command on Pi's user_bash path, including extension
// handling, configured Bash prefixes, interrupts and session recording.
import { quotePosix } from "./platform.ts";

const powerShellArgs = "-NoProfile -NonInteractive -Command";
const interpreters = new Map([
  ["bash", "bash -c"],
  ["sh", "sh -c"],
  ["zsh", "zsh -c"],
  ["fish", "fish -c"],
  ["nu", "nu -c"],
  ["nushell", "nu -c"],
  ["pwsh", `pwsh ${powerShellArgs}`],
  ["powershell", `powershell ${powerShellArgs}`],
  ["cmd", "cmd.exe /d /s /c"],
]);
export const selectorHelp = `Choose a shell with !shell: command or !!shell: command (${[...interpreters.keys()].join(", ")}).`;

export function selectShell(
  command: string,
  windows = process.platform === "win32",
) {
  const selector = /^[a-z][\w-]*:/i.exec(command)?.[0];
  if (!selector || isPath(command, selector)) {
    return { command, shell: "Bash" };
  }
  const name = selector.slice(0, -1).toLowerCase();
  const script = command.slice(selector.length).trimStart();
  const invocation = interpreters.get(name);
  if (!invocation || !script) {
    return { error: selectorHelp };
  }
  if (name === "cmd" && !windows) {
    return { error: "cmd: requires Windows." };
  }
  return { command: invoke(name, invocation, script, windows), shell: name };
}

function invoke(
  name: string,
  invocation: string,
  script: string,
  windows: boolean,
) {
  // MSYS normally rewrites native arguments such as /c and paths in scripts.
  const native = ["cmd", "powershell", "pwsh", "nu", "nushell"].includes(name);
  const prefix = windows && native ? "MSYS2_ARG_CONV_EXCL='*' " : "";
  // MSYS escapes embedded double quotes with backslashes. CMD doesn't
  // decode those, so let CMD expand the quotes alongside its own %vars%.
  if (name === "cmd" && script.includes('"')) {
    const body = script.replaceAll('"', "%PI_HAND_DQ%");
    return `${prefix}PI_HAND_DQ='"' exec ${invocation} ${quotePosix(body)}`;
  }
  return `${prefix}exec ${invocation} ${quotePosix(script)}`;
}

// A Windows drive or URI scheme is not a shell selector.
function isPath(command: string, selector: string) {
  return selector.length === 2 || command.startsWith("//", selector.length);
}
