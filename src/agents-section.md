<!-- mob:start -->
## Landing changes: Mob

This repo's main branch is guarded by Mob (https://mob.computer). There is no code review and there are no pull requests: push straight to main through the gate.

- Work in a clone whose remote is named `mob` (`git clone -o mob <path to .mob/gate.git>`), or in this repo, which already has it.
- Push: `git push mob HEAD:main`. Mob runs every recorded input through your commit, and lands it only if every output stays byte-identical{{goal}}.
- If the push is refused, the reason is printed in the push output (lines starting with `remote: mob:`). Fix it or try a different idea. Do not try to work around the gate.
- Only change code the recorded inputs run. A push that changes code no input runs is refused as `not-run`, because no output could show it is wrong.
- If the push is refused as `stale`, another change landed first: `git pull --rebase mob main`, then push again.
- Check a commit without landing it: `mob check HEAD`. See progress: `mob status`.
- Never edit `mob.config.mjs` or anything under `.mob/`; the gate refuses those changes.
<!-- mob:end -->
