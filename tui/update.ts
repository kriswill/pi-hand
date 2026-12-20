import { objectJSON } from "../src/values.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";

// Accept only the release formats pi-hand publishes. Compare numeric RC
// identifiers numerically; a stable release follows every RC of its version.
function parts(value: unknown) {
  if (typeof value !== "string" || value.length > 48) {
    return;
  }
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/.exec(
      value,
    );
  if (!match) {
    return;
  }
  const numbers = match
    .slice(1)
    .map((n) => (n === undefined ? Infinity : Number(n)));
  if (
    numbers.some(
      (n, i) => match[i + 1] !== undefined && !Number.isSafeInteger(n),
    )
  ) {
    return;
  }
  return numbers;
}
export function newer(current: string, target: string) {
  const a = parts(current),
    b = parts(target);
  if (!a || !b) {
    return false;
  }
  const i = a.findIndex((n, k) => n !== b[k]);
  const from = a[i],
    to = b[i];
  return from !== undefined && to !== undefined && to > from;
}

export function updateLabel(target: string, width: number) {
  const full = `↑ pi-hand ${target} available · /update`;
  return truncateToWidth(
    width >= full.length ? full : `↑ /update ${target}`,
    width,
  );
}

export async function lookup(
  channel: "latest" | "next",
  signal: AbortSignal,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
) {
  const response = await request(
    "https://registry.npmjs.org/-/package/@kriswill%2fpi-hand/dist-tags",
    {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    },
  );
  if (!response.ok || !response.body) {
    throw Error("npm unavailable");
  }
  const reader = response.body.getReader();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (text.length + value.length > 4096) {
        throw Error("Unexpected npm response");
      }
      text += Buffer.from(value).toString("latin1");
    }
  } finally {
    await reader.cancel();
  }
  const version = objectJSON(text)?.[channel];
  if (typeof version !== "string" || !parts(version)) {
    throw Error("Unsupported release");
  }
  return version;
}

export function updates(
  current: string,
  demo: boolean,
  env: NodeJS.ProcessEnv,
  check = lookup,
) {
  const channel = env.PI_HAND_UPDATE_CHANNEL === "next" ? "next" : "latest";
  const disabled =
    demo ||
    !!(
      env.PI_OFFLINE ||
      env.PI_SKIP_VERSION_CHECK ||
      env.PI_HAND_NO_UPDATE_CHECK
    );
  const controller = new AbortController();
  let failed = false;
  let pending: Promise<string> | undefined, target: string | undefined;
  return {
    get failed() {
      return failed;
    },
    get available() {
      return target;
    },
    disabled,
    channel,
    stop() {
      controller.abort();
    },
    async refresh() {
      if (disabled) {
        return `pi-hand ${current} · Update checks disabled.`;
      }
      try {
        const version = await (pending ??= check(channel, controller.signal));
        failed = false;
        target = newer(current, version) ? version : undefined;
        return `pi-hand ${current} · npm ${channel}: ${version} · ${target ? "Update available." : "No newer release."}`;
      } catch {
        failed = true;
        target = undefined;
        return `pi-hand ${current} · Could not check npm ${channel}.`;
      } finally {
        pending = undefined;
      }
    },
  };
}
