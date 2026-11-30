# semver speed-up: a Hermes swarm through Mob

10 [Hermes Agent](https://github.com/NousResearch/hermes-agent) sub-agents, driven by Mob's [Hermes plugin](../../hermes/), pushed speed-ups straight to main of a private copy of [semver](https://github.com/npm/node-semver) 7.8.6. No human reviewed the diffs. semver's official tests were hidden from the swarm and used only at the end. Run on 2026-11-30; setup and scripts in [`experiments/semver-hermes/`](../../experiments/semver-hermes/).

| | |
|---|---|
| Model | DeepSeek V4.1 Flash, for the main Hermes agent and its sub-agents |
| Agents | 10 sub-agents, 2 rounds of up to 60 steps each |
| Active time | 36 minutes (03:01 to 03:37 UTC) |
| Speed vs the original, recorded inputs | **2.29×** |
| Official tests broken (of 23,452 checks in 54 files) | **0** |
| Differences on unseen inputs (of 47,760) | **0** |
| Changes landed | 4 |
| Changes refused | 9 (8 not faster, 1 speed-up not reproducible) |
| · changed the output | 0 |
| Model calls | 1,300 (1,140 in the run, 160 in a first attempt that ran out of memory) |
| Tokens | 61.6M input (59.6M of them cached), 0.74M output |
| Machine | 2 cores, 3.9 GB memory |

The change itself, one commit per landed push: [`landed.patch`](landed.patch).

## The gate

- **Contract:** every exported function of semver, with each option (`loose`, `includePrerelease`, the legacy boolean), invalid and odd input (leading `v` and `=`, whitespace, huge numbers, 300-character prereleases), and large version lists so a pass has enough work to time. 9,556 inputs in all, 1,154 of which throw; the error text is recorded too. One pass takes about 105 ms.
- **Self-test:** 300 bugs planted from 492 possible places. The recorded outputs refused 223; 4 more got past, Mob found an input for each, and `mob init --fix` added them. Final: **227 of 300 refused (76%)**. The other 73 change nothing Mob could find. Every function is reached except `debug`, which only prints when `NODE_DEBUG` is set.
- **Timing noise:** main against itself, 0.998×.

## What landed

| Time (UTC) | Speed vs main | Change |
|---|---|---|
| 03:06 | 1.050× | cheaper lookups in the range-parse cache |
| 03:08 | 1.498× | cache parsed version parts by raw string and `loose` flag |
| 03:11 | 1.336× | `satisfies()` reuses the last Range it built |
| 03:31 | 1.089× | comparators test parsed versions directly; `maxSatisfying` and `minSatisfying` parse each candidate once |

The first three landed in round 1, the fourth in round 2.

## What was refused

All 9 kept every output the same; none was clearly faster.

- **Not faster (8):** raising the range-cache size (0.970×), skipping range rewrites (0.968×), single-pass `simplifyRange` (0.874×), and five changes between 1.006× and 1.150× whose 95% lower bound stayed under 1. Two of those, 1.150× and 1.137×, may be real gains that the timing noise on 2 cores hid.
- **Not reproducible (1):** `sort` and `rsort` parsing each version once, 1.063× on the first timing run, not confirmed on the second.

No push was refused as stale.

## Final checks

- **Hidden official tests:** semver's own suite (`tap`, 54 files, 23,452 checks) passes on the final code, as on the original.
- **Unseen inputs:** the contract's input generator with 5 other seeds, 47,760 inputs, run on the original and the final code: 0 differences.
- **Changed objects:** the landed changes add caches, so `holdout.mjs` also changes SemVer and Range objects after creating them (`inc()`, pushing to `prerelease` and `build`) and calls the same functions again. Results match the original, with one exception: after a caller empties a Range's internal `set` by hand, `satisfies()` on the same range string returns `false` in the original and `true` in the final code. The original's own range cache is already broken by that edit (building the same range again throws), so this does not affect normal use.

## How the run went

- **Setup:** Hermes was asked once, in a single sentence, to load the plugin's skill and run 10 sub-agents for 2 rounds. It made the clones, profiled semver, gave each agent a part of the library, ran both rounds, pulled the result into the repo, and reported `mob status`.
- **Out of memory, first attempt:** Hermes starts a TypeScript checker for each folder an agent edits. With 10 agents, those ran the 3.9 GB machine out of memory after 3 minutes, before anything landed. With `lsp.enabled: false` memory stayed near 1 GB. The plugin's README and skill now say so.
- **Noise:** 2 cores shared by 10 agents and the gate's timing runs. Mob refused rather than land an unconfirmed speed-up, so the noise cost speed, not correctness.
- **Hands off:** after round 2, the main Hermes agent pushed one leftover change itself (refused, 1.008×). Mob's guide says whoever runs the swarm should not change code; the plugin's skill now says it plainly.
- **Status:** the main agent read `mob status` in a terminal instead of the plugin's `mob_status` tool. The skill now names the tool.
- **Found in Mob:** semver's `.gitignore` hides every file it does not list, so `mob.config.mjs` was silently not committed. `mob init` now stops and names the line to add.
