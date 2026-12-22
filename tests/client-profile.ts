import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configure, fixture } from "./fixture.ts";
import { cwd, home, agent, png } from "./client-workspace.ts";
await mkdir(cwd);
await mkdir(join(agent, "extensions"), { recursive: true });
await configure(agent, true);
// A checkout and an older catalog copy both register the public --hand flag.
const checkout = join(agent, "extensions", "checkout.ts");
const legacy = join(agent, "extensions", "legacy.ts");
const oldProfile = `export default function(pi) {
    pi.registerFlag('hand', { type: 'boolean', default: false });
  }`;
await writeFile(legacy, oldProfile);
await writeFile(
  checkout,
  `export { default } from ${JSON.stringify(join(import.meta.dir, "../src/index.ts"))};`,
);
await writeFile(
  join(agent, "settings.json"),
  JSON.stringify({ defaultProvider: "localtest", defaultModel: "fixture" }),
);
await mkdir(join(agent, "prompts"));
await writeFile(
  join(agent, "prompts", "context.md"),
  "SYNTHETIC TEMPLATE $ARGUMENTS",
);
fixture.usage = true;
await writeFile(join(cwd, "pixel.png"), Buffer.from(png, "base64"));
await writeFile(
  join(home, "wl-copy"),
  `#!/usr/bin/env bash
printf %s "$*" > "$HOME/copy-type"
cat > "$HOME/copied"`,
  { mode: 0o700 },
);
await writeFile(
  join(home, "wl-paste"),
  `#!/usr/bin/env bash
[[ "$*" == '--no-newline --type image/png' ]] || exit 1
cat pixel.png`,
  { mode: 0o700 },
);
await writeFile(
  join(agent, "extensions", "test.ts"),
  `export default function(pi) {
    pi.on('before_agent_start', event => {
      if (event.prompt === 'force test') event.systemPromptOptions.forceSystemPrompt = 'FIXED';
    });
    pi.registerCommand('surface', {description:'Fixture UI', handler:async (args,ctx) => {
      if (args === 'clear') {
        ctx.ui.setWidget('above', undefined); ctx.ui.setWidget('below', undefined);
        ctx.ui.setStatus('above',undefined); return;
      }
      const text = await ctx.ui.input('Type a title', 'Useful hint');
      ctx.ui.setStatus('above', 'SEPARATE_STATUS');
      ctx.ui.setWidget('above', ['FIRST_WIDGET_LINE', 'SECOND_WIDGET_LINE']);
      ctx.ui.setWidget('below', ['BELOW_WIDGET ' + text], {placement:'belowEditor'});
    }});
    pi.registerCommand('oops', { description: 'Throw', handler: async () => {
      throw new Error('Fixture extension failed');
    }});
    pi.registerCommand('replace', { description: 'Switch', handler: async (_, ctx) => {
      await ctx.newSession();
    }});
    pi.on('session_before_switch', async () => { await new Promise(r => setTimeout(r, 250)); });
    pi.registerCommand('question', { description: 'Fixture question', handler: async (_, ctx) => {
      const confirmed = await ctx.ui.confirm('Synthetic confirmation', 'Continue?');
      ctx.ui.notify(confirmed ? 'Accepted fixture' : 'Declined fixture');
    }});
  }`,
);
export { checkout, oldProfile, legacy };
