import type { Client, Reply } from "./client.ts";

import { parseArgs } from "@earendil-works/pi-coding-agent";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { modelPreference } from "./model-preference.ts";
import { clean } from "./view.ts";

export class ModelControls {
  private readonly preference: ReturnType<typeof modelPreference>;
  private savedModel;
  private readonly requestedEffort;
  private restoring?: string;
  private restoringEffort?: string;
  private effortFailed = false;
  private restoreFailed = false;
  private selection?: string;
  private pickerRequest?: string;
  cancelPicker() {
    const pending = !!this.pickerRequest;
    this.pickerRequest = undefined;
    return pending;
  }

  constructor(private readonly client: Client) {
    const { scripted, config } = client;
    this.preference = scripted ? undefined : modelPreference(config.args);
    this.savedModel = this.preference?.read();
    this.requestedEffort = this.savedModel && parseArgs(config.args).thinking;
  }

  get pending() {
    return !!(this.pickerRequest || this.selection);
  }

  get failed() {
    return this.restoreFailed || this.effortFailed;
  }

  request(command: "/model" | "/effort") {
    this.pickerRequest =
      command === "/model"
        ? this.client.api.send({ type: "get_available_models" })
        : this.client.api.send({ type: "get_available_thinking_levels" });
  }

  restore(snapshot: RpcSessionState) {
    const { api } = this.client;
    // Restore once, before the first prompt can be sent. Pi RPC checks
    // the exact provider/id against the available registry and auth.
    const saved = this.savedModel;
    this.savedModel = undefined;
    if (
      saved &&
      !snapshot.messageCount &&
      !snapshot.isStreaming &&
      !snapshot.isCompacting &&
      (saved.provider !== snapshot.model?.provider ||
        saved.id !== snapshot.model.id)
    ) {
      this.restoring = api.send({
        type: "set_model",
        provider: saved.provider,
        modelId: saved.id,
      });
      return true;
    }
    return false;
  }

  failure(id?: string) {
    this.finishPicker(id);
    let retry = false;
    if (this.restoring && id === this.restoring) {
      this.restoring = undefined;
      this.restoreFailed = retry = true;
    }
    if (this.restoringEffort && id === this.restoringEffort) {
      this.restoringEffort = undefined;
      this.effortFailed = retry = true;
    }
    if (this.selection && this.selection === id) {
      this.selection = undefined;
    }
    return retry;
  }

  report() {
    const { chat, session } = this.client;
    if (this.restoreFailed) {
      chat.note(
        "Saved model unavailable. Check /status or choose another with /model before sending a prompt.",
        true,
      );
    }
    if (
      this.requestedEffort &&
      (this.effortFailed ||
        session.state?.thinkingLevel !== this.requestedEffort)
    ) {
      chat.note(
        `Could not apply --thinking ${this.requestedEffort}. Current effort: ${session.state?.thinkingLevel ?? "unknown"}. Check /effort before sending a prompt.`,
        true,
      );
    }
  }

  private finishPicker(id?: string) {
    if (!id || id !== this.pickerRequest) {
      return false;
    }
    return this.cancelPicker();
  }

  private accept(id?: string) {
    const { run, editor, dialog, session } = this.client;
    return (
      this.finishPicker(id) &&
      !editor.getText() &&
      !run.busy &&
      !dialog.active &&
      session.ready
    );
  }

  models(e: Reply<"get_available_models">) {
    const { scripted, api, chat, run, menu, session } = this.client;
    if (!this.accept(e.id)) {
      return;
    }
    const models = e.data.models
      .map(({ provider, id, name }) => ({
        provider,
        id,
        name: `${provider}/${id}`,
        group: "Model",
        description:
          provider === session.state?.model?.provider &&
          id === session.state.model.id
            ? "current"
            : clean(name),
      }))
      .filter((m) => !/[\p{Cc}\p{Cf}]/u.test(m.name));
    if (!models.length) {
      chat.note(
        scripted
          ? "No demo model available."
          : "No models available. Retry /login, then /model. Check that you are using the same Pi profile.",
        true,
      );
    } else {
      menu.choose(
        this.preference
          ? "Choose model · remember for future pi-hand launches"
          : "Choose model",
        models,
        (name) => {
          const model = models.find((m) => m.name === name);
          if (model && !run.busy && session.ready) {
            this.selection = api.send({
              type: "set_model",
              provider: model.provider,
              modelId: model.id,
            });
          }
        },
      );
    }
  }

  levels(e: Reply<"get_available_thinking_levels">) {
    const { api, chat, run, menu, session } = this.client;
    if (!this.accept(e.id)) {
      return;
    }
    const choices = e.data.levels.map((level) => ({
      name: level,
      group: "Model",
      description: level === session.state?.thinkingLevel ? "current" : "",
    }));
    if (!choices.length) {
      chat.note("No reasoning levels available for this model.");
    } else {
      menu.choose("Reasoning effort", choices, (name) => {
        const level = e.data.levels.find((l) => l === name);
        if (level && !run.busy && session.ready) {
          api.send({ type: "set_thinking_level", level });
        }
      });
    }
  }

  selected(e: Reply<"set_model">) {
    const { api, chat } = this.client;
    if (this.restoring && e.id === this.restoring) {
      this.restoring = undefined;
      // Pi reapplies profile defaults on model switch. Reapply only the
      // explicit CLI effort, using the session-only RPC before first sync.
      if (this.requestedEffort) {
        this.restoringEffort = api.send({
          type: "set_thinking_level",
          level: this.requestedEffort,
        });
      } else {
        return "restore";
      }
      return "pending";
    }
    chat.note(`Model: ${e.data.provider}/${e.data.id}`);
    if (this.selection && this.selection === e.id) {
      this.selection = undefined;
      if (this.preference && !this.preference.save(e.data)) {
        chat.note(
          "Model selected for this session only. Could not save the pi-hand preference.",
          true,
        );
      }
    }
    return "selected";
  }

  effort(e: Reply<"set_thinking_level">) {
    const { chat } = this.client;
    if (this.restoringEffort && e.id === this.restoringEffort) {
      this.restoringEffort = undefined;
      return "restore";
    } else {
      chat.note("Reasoning effort updated.");
      return "selected";
    }
  }
}
