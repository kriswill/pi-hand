import type { Terminal } from "@earendil-works/pi-tui";
const noop = () => {};
export function fakeTerminal() {
  let output = "";
  let input: (data: string) => void = noop;
  const terminal = {
    columns: 102,
    rows: 52,
    kittyProtocolActive: false,
    write(data) {
      output += data;
    },
    start(onInput) {
      input = onInput;
    },
    stop: noop,
    drainInput: async () => {},
    moveBy: noop,
    hideCursor: noop,
    showCursor: noop,
    clearLine: noop,
    clearFromCursor: noop,
    clearScreen: noop,
    setTitle: noop,
    setProgress: noop,
    setProgramStatus: noop,
  } satisfies Terminal;
  return {
    terminal,
    input: (data: string) => input(data),
    output: () => output,
    reset: () => {
      output = "";
    },
  };
}
