# Self-test of the commonmark.js run's inputs

How good were the inputs the 20-agent swarm was checked against? This runs `mob init`'s self-test on commonmark.js 0.31.2 with the run's exact recorded inputs: the same 6,094 generated documents, each rendered in the same four configurations (HTML, smart punctuation, safe mode with source positions, XML). To rerun it: [`experiments/commonmark/selftest.mjs`](../../experiments/commonmark/selftest.mjs), with [`mob.config.mjs`](../../experiments/commonmark/mob.config.mjs) next to it, after the experiment's setup.

26 minutes on 4 cores.

| | Count |
|---|---|
| Places a bug was planted (every place one fits) | 1,168 |
| Refused by the recorded outputs | 980 (84%) |
| Got past them, and the search found an input that shows it | 0 |
| Got past them, and no input Mob tried shows any difference | 188 |
| … of those, in code no document ran | 76 |
| Functions no document ran | 27 |

Where the 112 bugs in code that ran went unnoticed:

- 77 delete a statement, mostly one that sets a field another line sets again (`this._firstChild = null;` in a constructor), `"use strict";`, or a reset that a later step repeats (`this.lastLineLength = 0;`).
- 35 swap an operator or a `true`/`false`, mostly at boundaries no Markdown input can reach, such as `attrs.length > 0` → `>= 0` where an empty list prints nothing either way.
- A few deserve a human look rather than a shrug, for example deleting `closer.node._literal = "\u2019";` (`lib/inlines.js:486`), the closing smart quote.

What it says about the published run: the inputs the swarm had to keep identical noticed 84% of all possible small bugs, and the search could not find a single input to add. That fits the end result: 0 differences on 10,013 real documents the swarm never saw. The 29 changes Mob refused that passed every official test are the other side of the same coin: the recorded inputs caught bugs the official tests did not.

The full list is in the `.mob/selftest.json` the run writes.
