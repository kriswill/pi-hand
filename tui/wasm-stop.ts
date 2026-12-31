/** Stops this program as Ctrl+Z does, and goes on after the shell's `fg`. */
export function stopper(terminal: { leave: () => void; enter: () => void }) {
  let waits: NodeJS.Timeout | undefined;
  /** Without a shell to go back to the system ignores it, and then this goes on. */
  function stop(who: number) {
    if (process.platform === "win32") {
      return;
    }
    process.off("SIGTSTP", asked);
    terminal.leave();
    process.kill(who, "SIGTSTP");
    // By then this has been stopped, if it was to be. SIGCONT can come first.
    waits = setTimeout(goOn, 100);
  }
  // Somebody else has sent it, to all who are to stop.
  const asked = () => stop(process.pid);
  function goOn() {
    clearTimeout(waits);
    process.off("SIGTSTP", asked).on("SIGTSTP", asked);
    terminal.enter();
  }
  process.on("SIGCONT", goOn).on("SIGTSTP", asked);
  return {
    /** The whole job, as the terminal itself would do it. Pi is a job of its own. */
    stop: () => stop(0),
    close() {
      clearTimeout(waits);
      process.off("SIGCONT", goOn).off("SIGTSTP", asked);
    },
  };
}
