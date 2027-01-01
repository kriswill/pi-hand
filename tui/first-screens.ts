// The first screen of each client, drawn without a terminal for `--self-test`.
import { join } from "node:path";
import { wire } from "./client.ts";
import { root } from "./layout.ts";
import { face, heard, said } from "./wasm-face.ts";
import { start } from "./wasm-start.ts";

const columns = 80;
const rows = 24;
/** Both clients show it until Pi answers, and here no Pi does. */
const always = "Starting Pi…";
function seen(screen: string) {
  if (!screen.includes(always)) {
    throw Error(`its first screen lacks “${always}”`);
  }
  return "draws its first screen";
}

const nothing = () => {};
export function todaysScreen() {
  const { client } = wire(
    // With a saved session it would look up the user's last model.
    { cwd: process.cwd(), bin: "", args: ["--no-session"], env: {} },
    { send: () => undefined, close() {}, async run() {} },
    {
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
      scripted: false,
    },
  );
  const { ui, terminal, clock } = client;
  let screen = "";
  // The real one would talk to the user's terminal.
  const kept = {
    columns,
    rows,
    write: (text: string) => void (screen += text),
    start: nothing,
    stop: nothing,
    setTitle: nothing,
    setProgress: nothing,
    setProgramStatus: nothing,
    hideCursor: nothing,
    showCursor: nothing,
  };
  for (const [name, value] of Object.entries(kept)) {
    Object.defineProperty(terminal, name, { value });
  }
  try {
    ui.start();
    ui.renderNow();
  } finally {
    clock(false);
    ui.stop();
  }
  return seen(screen);
}
/** `agent` is where it looks for the saved theme. */
export function wasmScreen(agent: string) {
  const tell = face(
    join(root, "wasm"),
    start({ argv: [], ask: "", trust: "" }, agent),
  );
  const size = Buffer.alloc(4);
  size.writeUInt16LE(columns, 0);
  size.writeUInt16LE(rows, 2);
  const { messages } = tell(heard.size, size);
  const drawn = messages.filter(({ kind }) => kind === said.screen);
  return seen(Buffer.concat(drawn.map(({ body }) => body)).toString("utf8"));
}
