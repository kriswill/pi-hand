let stopped = false;
/** The shell has the terminal, and nothing here may touch it. */
export const isStopped = () => stopped;
/** `kill %1` also makes a stopped program go on, just after it was told to end. */
const soon = 50;

/** Stops this program as Ctrl+Z does, and goes on after the shell's `fg`. */
export function stopper(terminal: {
  leave: () => Promise<void>;
  enter: () => void;
}) {
  let waits: NodeJS.Timeout | undefined;
  let leaving = false;
  let closed = false;
  /** Without a shell to go back to the system ignores it, and then this goes on. */
  async function stop(who: number) {
    if (process.platform === "win32" || leaving) {
      return;
    }
    leaving = true;
    process.off("SIGTSTP", asked);
    await terminal.leave();
    leaving = false;
    if (closed) {
      return;
    }
    stopped = true;
    process.kill(who, "SIGTSTP");
    // By then this has been stopped, if it was to be. SIGCONT can come first.
    waits = setTimeout(goOn, 100);
  }
  // Somebody else has sent it, to all who are to stop.
  const asked = () => void stop(process.pid);
  function goOn() {
    if (leaving) {
      return;
    }
    clearTimeout(waits);
    stopped = false;
    process.off("SIGTSTP", asked).on("SIGTSTP", asked);
    terminal.enter();
  }
  function told() {
    clearTimeout(waits);
    waits = setTimeout(goOn, soon);
  }
  process.on("SIGCONT", told).on("SIGTSTP", asked);
  return {
    /** The whole job, as the terminal itself would do it. Pi is a job of its own. */
    stop: () => void stop(0),
    close() {
      closed = true;
      stopped = false;
      clearTimeout(waits);
      process.off("SIGCONT", told).off("SIGTSTP", asked);
    },
  };
}
