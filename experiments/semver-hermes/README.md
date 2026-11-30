# semver: a Hermes swarm through Mob

The setup behind [the semver run](../../results/semver-hermes/README.md): 10 [Hermes Agent](https://github.com/NousResearch/hermes-agent) sub-agents, driven by the [Mob plugin](../../hermes/), push speed-ups to a private copy of [semver](https://github.com/npm/node-semver) 7.8.6. semver's official tests are hidden from the swarm and judge the result at the end.

## Rerun it

Needs Mob (`npm install -g @mobcomputing/mob`), Hermes with the Mob plugin enabled, and a model for the sub-agents.

```sh
experiments/semver-hermes/setup.sh /tmp/semver-run      # semver 7.8.6, tests hidden, mob init
```

Hermes settings used (`hermes config set <key> <value>`): `delegation.model deepseek-v4.1-flash`, `delegation.max_concurrent_children 10`, `delegation.oneshot_max_children 20`, `delegation.max_iterations 60`, `lsp.enabled false`. Then, in `/tmp/semver-run/semver`:

```sh
hermes chat -Q -q "Load the skill mob:mob. Mob is already set up in /tmp/semver-run/semver (the semver library, goal: faster). Run a swarm of 10 sub-agents on it, following the skill's Hermes section, to make semver faster. Run 2 rounds. Then report mob status."
```

Afterwards:

```sh
W=/tmp/semver-run; G=$W/semver/.mob/gate.git
experiments/semver-hermes/hidden-tests.sh main $W                    # semver's official tests
mkdir -p $W/ho/orig $W/ho/final
git --git-dir $G archive "$(node -p "require('$W/semver/.mob/meta.json').original")" | tar -x -C $W/ho/orig
git --git-dir $G archive main | tar -x -C $W/ho/final
node experiments/semver-hermes/holdout.mjs $W/ho/orig $W/ho/final $W/semver/mob.config.mjs
```

`holdout.mjs` reruns the contract's input generator with 5 other seeds and compares the original and the final code on those unseen inputs. Then it runs call sequences that change SemVer and Range objects after creating them, since the landed changes add caches.

## Files

- `mob.config.mjs`: the contract. Every exported function, each option, invalid input, and large version lists for timing.
- `mob.inputs.json`: the 4 inputs the self-test found (`mob init --fix`).
- `setup.sh`, `hidden-tests.sh`, `holdout.mjs`: as above.
