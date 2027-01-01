# Counters

Show the model its own context use, tokens, cost and time with each request. It can then see when to set old output aside.

## Turn it on

It is off by default. This turns it on for one start:

```sh
pi-hand --hand-telemetry
```

It works in projects that you trust, with compatible models. Requests can cost more, because Claude models can reuse less of the earlier conversation.

## Use it

| Type in a session | What it does |
| --- | --- |
| `/hand telemetry` | says whether the model gets the counters |
| `/hand telemetry on` | turns them on for this session |
| `/hand telemetry off` | turns them off for this session |
| `/status` | shows context, tokens and cost to you |
| `/hand stats` | shows you the last call, the run and the branch |

The last two work without the counters.

## More

- [Back to the README](../../README.md)
- [Counters for each request](../M2.md#m2c--per-call-telemetry): what is sent, and the cost
- [Signals](../M2.md#context-signals): when the model is told to review
- [Set it once](../CLIENT.md#set-once-what-would-need-an-option): from the release after 0.7.1
