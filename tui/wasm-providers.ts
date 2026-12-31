// The ways to sign in, one a line, for /login in the native client in blood/. Only
// Pi's own code knows them. Started by the client.
import { discoverProviders } from "./login.ts";

for (const { name, description, search, args } of await discoverProviders()) {
  process.stdout.write(
    `${JSON.stringify({ name, description, ...search, args })}\n`,
  );
}
