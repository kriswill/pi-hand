const flat = (text: string) => text.replaceAll(/\s+/g, "");
// Keep test-specific environment and server sockets separate, even in parallel runs.
export function terminalDriver(
  socket: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout = 8000,
) {
  function tmux(...args: Array<string>) {
    const p = Bun.spawnSync(
      ["tmux", "-S", socket, "-f", "/dev/null", ...args],
      { cwd, env },
    );
    if (p.exitCode) {
      throw Error(p.stderr.toString());
    }
    return p.stdout.toString();
  }
  const screen = () => tmux("capture-pane", "-p");

  async function waitFor(text: string, absent = false, wrapped = false) {
    const deadline = Date.now() + timeout;
    let pane = "";
    while (Date.now() < deadline) {
      pane = screen();
      if (
        (wrapped ? flat(pane).includes(flat(text)) : pane.includes(text)) !==
        absent
      ) {
        return pane;
      }
      await Bun.sleep(50);
    }
    throw Error(`Expected ${absent ? "no " : ""}${text}:\n${pane}`);
  }
  return { tmux, screen, waitFor, flat };
}
