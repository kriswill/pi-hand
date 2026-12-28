// Part of the lab's extension: Pi reads or writes late, and a new session opens
// while it does. `held` waits until a gate's file is gone.
import { at } from "./packaged-workspace.ts";

export const late = `  // Read the client's next get_state late. All later input waits behind it.
  const state = ${JSON.stringify(at("state"))};
  const { stdin } = process;
  if (!stdin.labHeld) {
    stdin.labHeld = [];
    const emit = stdin.emit.bind(stdin);
    stdin.emit = (name, ...args) => {
      const asks = name === "data" && String(args[0]).includes('"get_state"');
      if (stdin.labHeld.length || (asks && existsSync(state))) {
        stdin.labHeld.push([name, ...args]);
        return true;
      }
      return emit(name, ...args);
    };
    setInterval(() => {
      if (!existsSync(state)) {
        for (const event of stdin.labHeld.splice(0)) emit(...event);
      }
    }, 10).unref();
  }
  // Hold all that Pi writes while a gate is there. Pi goes on, and still takes
  // what the client sends. Then each line comes 15 ms after the one before.
  function delayOutput() {
    const { stdout } = process;
    const gates = [${JSON.stringify(at("output"))}, ${JSON.stringify(at("lag"))}];
    // Bun would go around \`_write\`.
    for (const key of Object.getOwnPropertySymbols(stdout)) {
      if (String(key).includes("FastPath")) stdout[key] = undefined;
    }
    const write = (chunk, done) => {
      for (let rest = chunk; rest.length; ) {
        try {
          rest = rest.subarray(writeSync(1, rest));
        } catch (error) {
          if (error.code !== "EAGAIN") return done(error);
          return void setTimeout(write, 5, rest, done);
        }
      }
      done();
    };
    stdout._writev = null;
    stdout._write = (chunk, encoding, done) => {
      const bytes = Buffer.from(chunk, Buffer.isBuffer(chunk) ? undefined : encoding);
      if (!gates.some((gate) => existsSync(gate))) return write(bytes, done);
      void held(gates[0]).then(() => setTimeout(write, 15, bytes, done));
    };
  }
  // Pi answers at once. Later a new session opens by itself and starts a run.
  pi.registerCommand("soon", {
    description: "Start a run in a new session when the gate opens",
    handler: async (_, ctx) => {
      delayOutput();
      void held(${JSON.stringify(at("timer"))}).then(() => ctx.newSession({
        withSession: async (next) => {
          void next.sendUserMessage("IN NEW");
          writeFileSync(${JSON.stringify(at("arrived"))}, "");
        },
      }));
    },
  });
  // Start a run in a new session. Pi answers the command when the gate opens,
  // and rejects it if it was called with "refused": the error has no text.
  pi.registerCommand("jump", {
    description: "Start a run in a new session",
    handler: async (args, ctx) => {
      await ctx.newSession({
        withSession: async (next) => { void next.sendUserMessage("IN NEW"); },
      });
      await held(${JSON.stringify(at("answer"))});
      if (args === "refused") throw { toString() { throw new Error("Refused after the switch"); } };
    },
  });
`;
