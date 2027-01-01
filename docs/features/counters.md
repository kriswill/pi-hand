# Context counters for the model

Give the model an estimate of how much context it’s using, plus token counts, cost and timing. This doesn’t grant permission to edit context.

**Just checking your usage?** `/status` shows session totals. `/hand stats` breaks down the last call, the run and the current branch. Neither requires sending counters to the model.

## Turn it on

Off by default. Run this in a trusted project with a compatible model:

```sh
pi-hand --hand-telemetry
```

With Claude, updates may reduce cache reuse and increase cost. This was simulated, not measured.

## Check or change it in a session

- `/hand telemetry`: check whether counters are active, off or unavailable.
- `/hand telemetry on` or `/hand telemetry off`: override the startup setting until you switch sessions or reload.

[Context edits](context.md) · [Save a default](settings.md) · [Context alerts](../M2.md#context-signals) · [What is sent](../M2.md#m2c--per-call-telemetry) · [Back to Features](../../README.md#features)
