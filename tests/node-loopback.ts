import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { once } from "node:events";

// Same fixture, served by the Node runtime already used by Pi on Windows.
export async function loopback(options: {
  hostname: string;
  port: number;
  fetch: (req: Request) => Promise<Response>;
}) {
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const chunks: Array<Buffer> = [];
    for await (const chunk of req) {
      if (!Buffer.isBuffer(chunk)) {
        throw Error("Expected HTTP bytes");
      }
      chunks.push(chunk);
    }
    const reply = await options.fetch(
      new Request(`http://127.0.0.1${req.url}`, {
        method: req.method,
        body: Buffer.concat(chunks).toString("utf8"),
      }),
    );
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    if (reply.body) {
      const reader = reply.body.getReader();
      res.once("close", () => {
        void reader.cancel();
      });
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        res.write(value);
      }
    }
    res.end();
  }
  const server = createServer((req, res) => {
    void serve(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(400);
      }
      res.end();
    });
  });
  server.listen(options.port, options.hostname);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw Error("Missing loopback port");
  }
  return {
    port: address.port,
    stop(force = false) {
      server.close();
      if (force) {
        server.closeAllConnections();
      }
    },
  };
}
