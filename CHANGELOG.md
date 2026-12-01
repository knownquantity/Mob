# Changelog

## 0.2.4

- **A hidden contract is caught.** `mob init` now stops when `.gitignore` hides `mob.config.mjs`, `mob.inputs.json` or `AGENTS.md`, and prints the lines to add. Found by the semver run, where the contract was silently not committed.
- **Changes no input runs are refused.** If a push changes JavaScript or Python code that no recorded input runs, the gate refuses it as `not-run`: no recorded output could show whether the change is wrong. On by default; `unrun: 'allow'` in `mob.config.mjs` turns it off. The coverage pass runs alongside the output check, and stops as soon as every changed line has run for Python.
- **`LANDED` means landed.** A push is reported as `LANDED` only after git has actually moved main. A change that passes but that git does not apply is logged as `not-applied`, not landed.
- **Whole crash errors are kept.** A crash saves its full error under `.mob/crashes/`; the refusal shows the last lines and names the file.
- **Rust bugs are planted too.** When the contract has a `build` command, the self-test plants bugs in Rust files, compiles each one, and leaves out those that no longer compile.
- **Python recording is cleaner.** Outputs are recorded without line tracking, which can change what the code does; coverage comes from a separate run.
