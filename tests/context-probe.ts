import { field } from "../src/values.ts";
import { writeFile } from "node:fs/promises";
import { requests } from "./fixture.ts";
export async function writeProbe(probe: string) {
  await writeFile(
    probe,
    `import { isDeepStrictEqual } from 'node:util';
    export default function (pi) {
      pi.on('session_before_compact', (event, ctx) => {
        if (event.reason === 'overflow' && ctx.sessionManager.getBranch().some(e =>
          e.type === 'message' && JSON.stringify(e.message).includes('CANCEL_ME'))) return { cancel: true };
      });
      pi.on('context', ({ messages }, ctx) => {
        const visible = ctx.sessionManager.buildSessionProjection().messages.filter(m => m.role !== 'system');
        ctx.ui.notify('mapping ' + messages.length + '/' + visible.length + ' ' + isDeepStrictEqual(messages,visible));
      });
    }`,
  );
}
export const user = (text: string) => ({
  role: "user",
  content: [{ type: "text", text }],
});
export const realUsers = (r: (typeof requests)[number]) =>
  r.messages.filter(
    (m) =>
      m.role === "user" &&
      !JSON.stringify(m.content).includes("SUMMARY_FIXTURE"),
  );
export const primarySince = (start: number) =>
  requests
    .slice(start)
    .filter((r) =>
      r.messages.some(
        (m) =>
          m.role === "system" &&
          JSON.stringify(m.content).includes("PROJECT_MARK"),
      ),
    );

export const userTexts = (messages: (typeof requests)[number]["messages"]) =>
  messages
    .filter((m) => m.role === "user")
    .map(({ content }) =>
      Array.isArray(content)
        ? content.map((part) => field(part, "text")).join("")
        : content,
    );
