# Mob for Hermes Agent

Hermes runs the swarm, Mob decides what lands. This [Hermes Agent](https://github.com/NousResearch/hermes-agent) plugin lets a swarm of Hermes sub-agents push straight to main through [Mob](https://mob.computer): a push lands only if every recorded output stays byte-identical (and, for goal `faster`, the code gets faster).

## Install

Needs Mob first: Node 22.13+, git, bubblewrap on Linux, and `npm install -g @mobcomputing/mob`.

```sh
git clone https://github.com/mobcomputing/Mob /tmp/Mob
cp -r /tmp/Mob/hermes ~/.hermes/plugins/mob
hermes plugins enable mob
```

Then ask Hermes to set up Mob on your repo and run a swarm on your goal. It follows the bundled skill (`mob:mob`).

Set the swarm size before you start. Hermes runs 10 sub-agents at once by default, and only 2 in a one-shot run (`hermes chat -q`):

```sh
hermes config set delegation.max_concurrent_children 20
hermes config set delegation.oneshot_max_children 20   # only for one-shot runs
```

For swarms of more than a few agents, also turn off Hermes's code checker: it starts a TypeScript server for each agent's folder, and 10 of them ran a 3 GB machine out of memory. The gate checks every push anyway.

```sh
hermes config set lsp.enabled false
```

## What it adds

- **Skill `mob:mob`:** Mob's [`SKILL.md`](../SKILL.md), plus how to run the swarm as `delegate_task` sub-agents.
- **Tool `mob_status`:** `mob status --json` for the agent riding the swarm.
- **`/mob status`** in a chat, and **`hermes mob status [--json]`** in a terminal.
- **A guard** (`pre_tool_call`): blocks edits to `mob.config.mjs` and `.mob/` and force pushes to the gate, and asks before `mob init --force`. The gate refuses commits to those files anyway; the guard also protects the gate itself.

## Test

```sh
python3 -m unittest discover hermes/tests   # from the Mob repo root
hermes plugins validate hermes
```

When Mob's `SKILL.md` changes, copy it to `skills/mob/SKILL.md` again and keep the Hermes section at the end; the test checks this.
