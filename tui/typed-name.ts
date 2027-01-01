import { posix } from "node:path";

/** How the user called this. Only Node says which link that was. Bun says where it leads,
 * so the launcher in front of it passes the name on, or else the shell that ran the link.
 * On Windows both names have the same launcher, and nobody knows. */
export function typedName(
  env: NodeJS.ProcessEnv = process.env,
  file = process.argv[1],
  bun = !!process.versions.bun,
) {
  const link = env.PI_HAND_TYPED ?? (bun ? env._ : file);
  return posix.basename(link ?? "") === "ph" ? "ph" : "pi-hand";
}
export const typed = typedName();
