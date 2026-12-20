import { spawnSync } from "node:child_process";
import type { Options } from "./rpc.ts";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { Item } from "./commands.ts";

export type Provider = Item & { args?: Array<string> };
type Registry = Pick<
  ModelRuntime,
  "getProviders" | "getModels" | "listCredentials"
>;
const safe = (s: string) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);

// Match Pi's `auth login` runtime, not the subset of chat models already available
// over RPC. No network catalog refresh, credential resolution or extension loading.
export async function discoverProviders(
  runtime?: Registry,
): Promise<Array<Provider>> {
  const pi =
    runtime ??
    (await ModelRuntime.create({
      allowModelNetwork: false,
      refreshOnCreate: false,
    }));
  const saved = new Map(
    (await pi.listCredentials()).map((c) => [c.providerId, c.type]),
  );
  const registry = pi.getProviders();
  const choices: Array<Provider> = [];
  for (const p of registry) {
    const { id } = p;
    // Pi resolves the first case-insensitive ID *or name* match. Never route a
    // selection to a different provider, or let a configured ID become a flag.
    if (
      !id ||
      !safe(id) ||
      id.trim() !== id ||
      id.startsWith("-") ||
      registry.find((x) =>
        [x.id, x.name].some((s) => s.toLowerCase() === id.toLowerCase()),
      ) !== p
    ) {
      continue;
    }
    const { label, add } = providerOptions(pi, p, saved.get(id), choices);
    addMethods(p, label, add);
  }
  return sortChoices(choices);
}
function sortChoices(choices: Array<Provider>) {
  // CommandMenu selects by label. Disambiguate duplicate display names.
  const names = new Set<string>();
  for (const row of choices) {
    if (names.has(row.name)) {
      row.name += ` (${row.args?.[0] ?? names.size})`;
    }
    if (names.has(row.name)) {
      throw Error("Ambiguous provider names");
    }
    names.add(row.name);
  }
  return choices.sort(
    (a, b) =>
      Number(!a.args) - Number(!b.args) ||
      Number(b.args?.[0] === "anthropic") - Number(a.args?.[0] === "anthropic"),
  );
}
export const setupHint =
  "No model selected. Use /login to connect a provider (Anthropic and others), then /model to choose a model. Never paste keys in chat.";
export function noModel(model?: { id: string; provider: string }) {
  return !model || (model.provider === "unknown" && model.id === "unknown");
}
export function signIn(config: Options, provider: Provider) {
  if (!provider.args) {
    return false;
  }
  console.log(
    `Pi sign-in · ${provider.name} · Ctrl+C to cancel. Wait for Pi’s new prompt below before entering anything.`,
  );
  const result = spawnSync(
    config.bin,
    [
      ...(config.runtimeArgs ?? []),
      ...(config.entry ? [config.entry] : []),
      "auth",
      "login",
      ...provider.args,
    ],
    { stdio: "inherit", env: config.env, cwd: config.cwd },
  );
  return result.status === 0;
}

type Entry = ReturnType<Registry["getProviders"]>[number];
function providerOptions(
  pi: Registry,
  { id, auth, name: providerName }: Entry,
  saved: string | undefined,
  choices: Array<Provider>,
) {
  const label =
    safe(providerName) && providerName.trim() ? providerName.trim() : id;
  const models = pi
    .getModels(id)
    .flatMap((m) => [m.id, m.name])
    .join(" ")
    .toLowerCase();
  function add(
    name: string,
    method: string,
    detail: string,
    type?: "api_key" | "oauth",
  ) {
    const title = safe(name) ? name : `${id} ${method}`;
    const description =
      [
        type && saved === type && "saved",
        !title.includes(method) && method,
        id !== label.toLowerCase() && id,
        safe(detail) && detail !== title && detail,
      ]
        .filter(Boolean)
        .join(" · ") || id;
    const aliases =
      `${id} ${label} ${method} ${detail} ${loginAlias(type, auth.oauth?.loginLabel)}`.toLowerCase();
    choices.push({
      name: title,
      description,
      group: "Model",
      search: { aliases, models },
      args:
        type === "oauth"
          ? [id]
          : type === "api_key"
            ? [id, "--api-key"]
            : undefined,
    });
  }
  return { label, add };
}
function loginAlias(type?: string, label?: string) {
  return type === "oauth" ? (label ?? "") : "";
}
function addMethods(
  { id, auth }: Entry,
  label: string,
  add: ReturnType<typeof providerOptions>["add"],
) {
  if (auth.oauth) {
    const name = oauthName(id, label);
    add(
      name,
      auth.oauth.isSubscription
        ? "OAuth · subscription · browser"
        : "OAuth · browser",
      auth.oauth.name,
      "oauth",
    );
  }
  if (auth.apiKey?.login) {
    const detail = auth.apiKey.name;
    const title = /api key/i.test(detail)
      ? `${label} API key`
      : `${label} credentials`;
    add(
      title,
      /api key/i.test(detail) ? "API key" : "credentials",
      detail,
      "api_key",
    );
  }
  if (!auth.oauth && !auth.apiKey?.login) {
    add(
      `${label} (external)`,
      "External setup",
      auth.apiKey?.name ?? "Ambient credentials",
    );
  }
}

function oauthName(id: string, label: string) {
  const name =
    id === "anthropic"
      ? "Anthropic Claude Pro/Max"
      : id === "openai-codex"
        ? "ChatGPT · OpenAI Codex"
        : `${label} OAuth`;
  return name;
}
