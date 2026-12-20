import {
  createEventBus,
  createExtensionRuntime,
  ExtensionRunner,
  ModelRuntime,
  ModelRegistry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { join } from "node:path";
import { tmpdir } from "node:os";
const runtime = await ModelRuntime.create({
  authPath: join(tmpdir(), `pi-hand-test-${crypto.randomUUID()}`),
  modelsPath: null,
  refreshOnCreate: false,
  allowModelNetwork: false,
});
function unexpected(): never {
  throw Error("Unexpected Pi fixture operation");
}
export function api(overrides: Partial<ExtensionAPI>): ExtensionAPI {
  return {
    events: createEventBus(),
    on: unexpected,
    registerTool: unexpected,
    registerCommand: unexpected,
    registerShortcut: unexpected,
    registerFlag: unexpected,
    getFlag: unexpected,
    registerMessageRenderer: unexpected,
    registerMarkdownTransformer: unexpected,
    registerEntryRenderer: unexpected,
    registerToolRenderer: unexpected,
    sendMessage: unexpected,
    sendUserMessage: unexpected,
    appendEntry: unexpected,
    appendUsage: unexpected,
    setSessionName: unexpected,
    getSessionName: unexpected,
    setLabel: unexpected,
    exec: unexpected,
    getActiveTools: unexpected,
    getAllTools: unexpected,
    registerPendingNamespace: unexpected,
    getPendingNamespaces: unexpected,
    getSettings: unexpected,
    setActiveTools: unexpected,
    getCommands: unexpected,
    setModel: unexpected,
    getThinkingLevel: unexpected,
    setThinkingLevel: unexpected,
    registerProvider: unexpected,
    unregisterProvider: unexpected,
    registerMcpServer: unexpected,
    unregisterMcpServer: unexpected,
    getMcpServers: unexpected,
    registerVirtualModel: unexpected,
    unregisterVirtualModel: unexpected,
    ...overrides,
  };
}
type UI = ExtensionContext["ui"];
type Manager = ExtensionContext["sessionManager"];
type Model = NonNullable<ExtensionContext["model"]>;
type Overrides = Partial<
  Omit<ExtensionContext, "ui" | "sessionManager" | "model">
> & {
  ui?: Partial<UI>;
  sessionManager?: Partial<Manager>;
  model?: Partial<Model>;
};
export function context({
  ui,
  sessionManager,
  model,
  ...options
}: Overrides = {}): ExtensionToolContext {
  const manager = SessionManager.inMemory();
  const base = new ExtensionRunner(
    [],
    { ...createExtensionRuntime(), getThinkingLevel: () => "off" },
    process.cwd(),
    manager,
    new ModelRegistry(runtime),
  ).createContext();
  const session = Object.assign(manager, sessionManager);
  if (sessionManager?.getSessionId) {
    session.getSessionId = () => {
      if (!sessionManager.getSessionId) {
        return unexpected();
      }
      return sessionManager.getSessionId();
    };
  }
  return {
    ...base,
    ...options,
    model: model && testModel(model),
    sessionManager: session,
    ui: { ...base.ui, ...ui },
    tools: [],
    executeTool: unexpected,
  };
}
export function testModel(overrides: Partial<Model> = {}): Model {
  return {
    id: "test",
    provider: "fixture",
    api: "openai-completions",
    name: "Fixture",
    baseUrl: "http://127.0.0.1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100_000,
    maxTokens: 100,
    ...overrides,
  };
}
