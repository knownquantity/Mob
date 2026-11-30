# Prettier push-to-main: setup notes (2026-11-28)

## Fixed rules (decided before the start; nothing changes them during the run)

| rule | setting |
| --- | --- |
| Model | DeepSeek V4.1 Flash (`--model=deepseek-v4.1-flash`) |
| Agents | 20; agents 1-5 are assigned to big structural rewrites from the start, the other 15 are split across the profile's hot spots |
| Thinking | capped at low effort from the start (`reasoning_effort: low` on every call) |
| What lands | every recorded output byte-identical, and faster than main in two paired timing runs (95% lower bound ≥ 1.0) |
| Stop | 4 active hours with no landing at least 3% faster than main, or 16 active hours in total; smaller gains still land but do not reset the clock |
| Allowance runs out mid-run | a pause: when every model call is refused (20 in a row), agents wait, the stop clock freezes (and is rolled back to the first refusal), and the one-line test call is retried hourly; the run resumes from saved progress when it works |
| Human changes | none during the run; if something breaks, the run stops and is reported as it happened |

The run records these in `data/state.json` (`fixedRules`) when it starts, and `finish.mjs` copies them into `results/pushmain-prettier.json`.

Prepared only. No swarm has run. Two one-line model calls were made: one `--ping` and nothing else in bulk (the self-test and `--print-prompt` make no model calls).

Code: `bench/pushmain-prettier/` (adapted from the commonmark.js harness `bench/pushmain/`, downloaded from thread T-01a21f93-184f-76ad-97de-9eed0d3078ac). Same gate, agent loop, controller, stop rule, and report format.
Work directory (not committed): `.amp/in/orb-backup/pushmain-prettier/`.

## Target
- Prettier **3.10.1** (latest stable, released 2026-11-12), source tarball of tag 3.10.1 from codeload.github.com, sha256 `e4b1e352073305b661e3d24e67bf575dc2a8114578e8600d2f8355ed2ee85370`. Extracted into its own directory (`download/`), treated as data.
- Private git repo `target/`, branch `main`, root commit `f974bc0`, no remote. The swarm may edit the `.js` files under `src/` except `src/cli/` and `src/experimental-cli/` (520 files). Dependencies (`node_modules/`, installed with the pinned yarn.lock and install scripts disabled) are shared and read-only.
- **Baseline = tag `baseline` (commit `7da191b`): 3.10.1 with the debug-only checks off.** The published npm build defines `process.env.NODE_ENV` as `"production"` when it is built (scripts/build/builders/javascript-module.js), which makes all the debug-only checks no-ops. The baseline commit applies the same substitution to 23 files in `src/`. The root commit `f974bc0` is the untouched 3.10.1.
  - Exception: the two plugin-loading files (`src/main/plugins/load-builtin-plugins.js`, `builtin-plugins/utilities.js`) keep the source tree's development plugin list. The production list leaves out parsers that the npm package ships separately (oxc, yuku, hermes, ...), and with it 12,385 of Prettier's own tests fail with "Couldn't resolve parser". This is a packaging difference, not a debug check, and it changes no output.
  - Confirmed: the npm package `prettier@3.10.1` (integrity sha512-70vp3ZUY…, checked against the registry) has the checks removed (`var assertDoc = true ? noop_default : …`). It formats all 5,670 recorded outputs byte-identically, including the 18 error messages. The new baseline also reproduces the recording exactly (same sha256 of expected.json).
  - Turning the checks off made formatting **1.26× faster** (lower bound 1.20×) than the dev-mode source, much more than the 8% from `assert-doc` alone. The swarm starts from this faster baseline and cannot claim that gain.

## Hidden judge
- `tests/` and `jest.config.js` moved out of the target into `hidden/`. Gate jobs run under Node's permission model and cannot read it; agents only see the file they are assigned.
- Run on the baseline: **1,504 suites, 36,796 tests, 36,796 passed** (14,528 snapshots), about 15 s with 8 workers. Same on the untouched 3.10.1.
- Sanity check: one changed line in the CSS printer fails 13 tests.
- `node bench/pushmain-prettier/judge.mjs <dir>`; `finish.mjs` runs it on the baseline (`original/`) and the final main.

## Corpus (recorded, gate) and holdout (never shown)
`collect.mjs --set=corpus|holdout`. Each repository is pinned to a commit (in `<set>/sources.json`), and the two sets share no repository.

| set | files | characters | repositories |
| --- | --- | --- | --- |
| corpus | 2,835 | 13.1 M | 18: react, eslint, express, jquery, vite, vue core, zod, bootstrap, animate.css, Semantic-UI, bulma, starter-workflows, kubernetes/examples, mdn/learning-area, element-plus, Casper, apollo-client, date-fns (0 matched) |
| holdout | 1,153 | 4.4 M | 11: axios, nest, sveltejs/kit, normalize.css, pico, vue-element-admin, mdn/dom-examples, prometheus helm-charts, rust book, TryGhost/Source, ant-design |

Corpus by parser: babel 421, flow 450 (React), typescript 570, yaml 366, markdown 210, vue 160, scss 162, css 140, mdx 100, html 120, json 70, less 44, glimmer 20, graphql 2.

Recording: every corpus file in two option sets (defaults; and printWidth 100, tabWidth 4, no semicolons, single quotes, no trailing commas, no bracket spacing, arrowParens avoid, proseWrap always) = 5,670 outputs. 9 files throw in the original (8 Handlebars, 1 JS); their error text is recorded and must stay the same. The gate's check runs defaults forward and the other set backward, in 55-80 s.

## Timing
- Workload: every 24th corpus file that does not throw: 119 files, 603 K characters, all 13 languages. One pass ≈ 1.13 s on a timing core on the baseline (was ≈ 1.45 s with the debug-only checks on).
- Method: the sibling's paired, interleaved A/B (both copies on every file, order alternated, now over two passes per sample so first-runner effects cancel), 11 samples, one-sided 95% sign-test lower bound, two runs, cores 6-7. A run takes about 80 s.
- Changes from the commonmark.js gate, both found by A/A tests: inputs are copied to flat strings before timing (a ~4% bias toward whichever side read a fresh string first), and V8's GC helper threads stay on (`--max-semi-space-size=64` instead of `--single-threaded --max-semi-space-size=256`), which cut the spread and made runs 25% faster.
- A/A on the baseline (vs an identical copy, 4 runs, one while a profile ran on the check cores): median ratios 0.980, 0.990, 1.001, 1.005; ratio spread (IQR) 3.8-5.1%; lower bounds 0.968-0.978, so none would have landed. Before the baseline change, 6 runs gave 0.978-1.006 with spread 2.3-3.8%. Noise is higher than for commonmark.js (~1%), so the gate realistically needs a change to be about 2-3% faster.

## Gate self-test (scratch copy, no model)
Run before the baseline change, with PUSHMAIN_DIR on a scratch copy:
- turning off the development-only doc checks: **landed**, 1.091x and 1.082x (lower bounds 1.082, 1.073)
- one-character CSS printer break: **refused (output)**, 806 outputs differ
- a no-op whitespace change: **refused (not-faster)**, 0.988x, lower bound 0.972
- after a restart, resuming from saved state, the first change again: **refused (bad-edit)**, it no longer applies to main

`--self-test` now sends only the last two kinds; the dev-check change is part of the baseline.

## Hot spots (baseline, self time, profile on cores 0-4)
About 60% of the time is in Prettier's own `src/`. The rest is parsers (typescript + typescript-estree about 8%, @babel/parser 3.5%, micromark 3%, yaml 2%), option validation (vnopts 6%), and GC (4%). The profile is flat: no single function of Prettier's own is above about 2%.
1. option normalization (vnopts createSchema/_applyNormalization/recordFromArray + normalizeFormatOptions): about 6-7%, done on every format() call
2. doc utilities: getDocType, traverseDoc, propagateBreaks (src/document/utilities): about 5%
3. AST path walking: `ast-path.js` each/call: about 4.4%
4. `ast-to-doc.js` (mainPrintInternal, callPluginPrintFunction): about 3%
5. CSS locations: `language-css/loc.js` (calculateNodeLoc, fillEmptyChildLocs) + addTypePrefix: about 4.5%
6. doc printer `printDocToString` + getStringWidth: about 3%
7. Markdown `splitText`/preorder: about 2%
8. `getOrInsertComputed` (src/utilities/get-or-insert.js): 1.6%
The run re-profiles each new main and splits agents across the top 10 functions by share.

## Start
```
amp orb service start pushmain-prettier --cwd /home/user/workspace/repo --command 'exec taskset -c 0-5 node bench/pushmain-prettier/run.mjs --model=deepseek-v4.1-flash >> /tmp/pushmain-prettier.log 2>&1'
```
Model: `--model=` or MOB_MODEL_NAME. Key: MOB_API_KEY. Endpoint: OpenCode Go by default (MOB_MODEL_BASE_URL overrides); the x-opencode-session header is sent per agent. `--agents=N` (default 20). `--ping` makes one test call. Stops after 4 active hours (`PUSHMAIN_STALL_HOURS`, default 4) without a landing at least 3% faster than main (`PUSHMAIN_RESET_MIN`, default 1.03), as in the commonmark.js harness; smaller gains still land but do not extend the run, and paused orb time does not count or 16 h total, then runs `finish.mjs` (curve, hidden judge, holdout) and writes `results/pushmain-prettier.json` and `.svg`.
