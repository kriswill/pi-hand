// A photo of any terminal program, without a window: blootty runs it and a browser draws it.
//   bun dev/photo.ts OUT.png [--size 100x40] [STEP]... -- COMMAND [ARGUMENT]...
// Steps run in order: --wait TEXT waits until the screen shows it, --keys KEYS types, with
// escapes as in JSON ("ls\r", "\u001b[A"), and --sleep MILLISECONDS waits.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";
import { blootty, explained, program } from "./blootty.ts";
import { draw, readFrame } from "./frame.ts";

type Step = JsonObject | number;
// Twice the usual size, for a sharp picture.
const cell = { cell_width: 20, cell_height: 44 };

const usage =
  "usage: photo.ts OUT.png [--size 100x40] [--wait TEXT | --keys KEYS | --sleep MILLISECONDS]... -- COMMAND [ARGUMENT]...";
function step(name: string, value: string): Step {
  switch (name) {
    case "--wait":
      return { do: "wait", text: value, timeout: 15_000 };
    case "--keys":
      return { do: "raw", ...objectJSON(`{"text":"${value}"}`) };
    case "--sleep":
      if (/^\d{1,5}$/u.test(value)) {
        return Number(value);
      }
      break;
    default:
  }
  throw Error(usage);
}
export function options(args: Array<string>) {
  const split = args.indexOf("--");
  const [out, ...rest] = args.slice(0, Math.max(split, 0));
  const command = args.slice(split + 1);
  if (!out || out.startsWith("--") || !command.length || rest.length % 2) {
    throw Error(usage);
  }
  const steps: Array<Step> = [];
  let size = { cols: 100, rows: 40 };
  for (let i = 0; i < rest.length; i += 2) {
    const [name = "", value = ""] = rest.slice(i, i + 2);
    if (name === "--size" && /^[1-9]\d{0,2}x[1-9]\d{0,2}$/u.test(value)) {
      const [cols = 0, rows = 0] = value.split("x").map(Number);
      size = { cols, rows };
    } else {
      steps.push(step(name, value));
    }
  }
  return { command, size, steps, out: resolve(out) };
}

async function photograph({
  command,
  size,
  steps,
  out,
}: ReturnType<typeof options>) {
  const terminal = blootty(program());
  const ask = async (request: JsonObject) => {
    const answer = await terminal.ask(request);
    if (answer.error !== undefined) {
      throw Error(explained(answer));
    }
    return answer;
  };
  try {
    await ask({
      do: "start",
      command,
      cwd: process.cwd(),
      ...size,
      ...cell,
    });
    for (const one of steps) {
      await (typeof one === "number" ? Bun.sleep(one) : ask(one));
    }
    // It may still be about to answer the last step.
    await Bun.sleep(300);
    const frame = readFrame(await ask({ do: "frame" }));
    writeFileSync(out, await draw(frame));
    return frame.pictures;
  } finally {
    await terminal.end();
  }
}
if (import.meta.main) {
  const wanted = options(process.argv.slice(2));
  const pictures = await photograph(wanted);
  process.stdout.write(`${wanted.out}\n`);
  for (const p of pictures) {
    process.stdout.write(
      `picture ${p.id}: column ${p.col}, row ${p.row}, ${p.width}×${p.height} pixels\n`,
    );
  }
}
