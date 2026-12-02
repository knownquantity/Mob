# Changelog

## Unreleased

- **macOS: repos under the temp folder work.** The temp folder sits under `/var`, a link to `/private/var`, and the gate's checker was not allowed to read `/var`, so checks and pushes there crashed with `ERR_ACCESS_DENIED`. The gate now passes it real paths.
- **macOS: `build` commands run.** The macOS sandbox let checks run only Node and Python, so a build such as `sh build.sh` failed with `Operation not permitted`. A build may now also run system tools (`/bin`, `/usr/bin` and the like) and programs in the folders it lists in `build.reads`, as on Linux.
- **Cleaner code, same behavior.** 44 refactors from the Mob-on-Mob run, each landed through Mob's own gate (`results/mob-on-mob/`).

## 0.2.4

- **A hidden contract is caught.** `mob init` now stops when `.gitignore` hides `mob.config.mjs`, `mob.inputs.json` or `AGENTS.md`, and prints the lines to add. Found by the semver run, where the contract was silently not committed.
- **Changes no input runs are refused.** If a push changes JavaScript or Python code that no recorded input runs, the gate refuses it as `not-run`: no recorded output could show whether the change is wrong. On by default; `unrun: 'allow'` in `mob.config.mjs` turns it off. The coverage pass runs alongside the output check, and stops as soon as every changed line has run for Python.
- **`LANDED` means landed.** A push is reported as `LANDED` only after git has actually moved main. A change that passes but that git does not apply is logged as `not-applied`, not landed.
- **Whole crash errors are kept.** A crash saves its full error under `.mob/crashes/`; the refusal shows the last lines and names the file.
- **Rust bugs are planted too.** When the contract has a `build` command, the self-test plants bugs in Rust files, compiles each one, and leaves out those that no longer compile.
- **Python recording is cleaner.** Outputs are recorded without line tracking, which can change what the code does; coverage comes from a separate run.
