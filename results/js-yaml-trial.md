# Trial: `mob init` on js-yaml 4.1.0

A first run of Mob on a real library that no one wrote with Mob in mind.

## Setup

- `mob init` took about 4 seconds.
- The config records 1,561 inputs: js-yaml's benchmark samples, its test samples, some edge cases, and 1,500 generated documents. The check is load, then dump with sorted keys.
- Protected files: `test/`, `benchmark/`, `package.json`.
- Timing the unchanged code against itself gave 1.006×, so the timing is steady.

## Pushes

| Change | Result |
|---|---|
| Add a Mob section to AGENTS.md | Landed (only documentation changed) |
| Use native `codePointAt` | Refused: slower (0.963×) |
| Parse integers with `Number()` | Refused: not faster (1.013×, lower bound 0.999) |

The third change is also a real bug: `-0x1F`, `-0o17` and `+0b11` become `NaN`. js-yaml's own tests catch it. Mob's recorded inputs had no signed hex, octal or binary numbers, so its outputs stayed the same. Mob refused the change only because it wasn't faster.

## Injected bugs

80 random operator flips (`===`→`!==`, `<`→`<=`, `+`→`-`, …) were put into js-yaml's `lib/` files. Each one was checked two ways: did Mob's recorded outputs change, and did js-yaml's own test suite fail?

| | Count |
|---|---|
| Caught by Mob | 53 |
| Caught by js-yaml's tests | 67 |
| Caught by both | 52 |
| Caught only by Mob | 1 |
| Caught only by the tests | 15 |
| Caught by neither | 12 |

The bugs that only the tests caught are in code the recorded inputs never reach: dumper options, error messages, integer and float edge cases, and the `!!pairs` type.

## What this means

Mob is only as strong as the inputs it records. Here, a hand-written input list missed paths that a mature test suite covers.

## The fix: `mob init` now tests its own inputs, and finds the missing ones

`mob init` now plants a small bug at every place in the code where one fits: operator swaps (`===`→`!==`, `<`→`<=`, `+`→`-`, `&&`→`||`, `true`→`false`) and deleting one statement. It runs the normal output check on each. For each bug the recorded outputs miss, it searches for an input that shows the bug by changing recorded inputs a little, again and again, then shrinking the one that works. `mob init --fix` adds the inputs it finds to `mob.inputs.json`, commits it, and records again.

On js-yaml, starting from the original hand-written inputs (no signed-number input), it took 21 minutes on 4 cores:

| | Count |
|---|---|
| Places a bug was planted | 2,213 |
| Refused by the original recorded outputs | 1,351 |
| Got past them; Mob found an input that shows each one | 197 (175 distinct inputs added) |
| Of those, refused after recording again | 197 of 197 |
| No input Mob tried shows any difference ("probably change nothing") | 665 |

The test that matters: the `Number()` commit, which broke `-0x1F` and earlier passed the output check, is now refused by an input Mob found on its own:

```
WOULD BE REFUSED (changed-output): 1 recorded output(s) differ
first difference: input #1714 "-0x4"
  expected: {"loaded":-4,"dumped":"-4\n"}
  got:      {"loaded":{"$":"NaN"},"dumped":".nan\n"}
```

Operator swaps alone were not enough: an earlier version planted only those, found 102 inputs, and the `Number()` commit still passed (the sign line's bug was shown by the input `-0`, which never touches hex). Deleting `ch = value[0];` is a bug that only a signed hex, octal or binary number shows, and the search found one.

What stays: the 665 "probably change nothing" bugs, about half of them in code no input ran, are listed in `.mob/selftest.json` for a person to look over. Planting bugs tests the inputs against bugs of these kinds; a real bug of a different kind can still get through.

## Faster self-test (second version)

Each planted bug is now checked in one job: the recorded inputs that caught earlier bugs go first, and inputs found for earlier bugs are tried before a new search. Checks run on every core, each with an equal share of 60% of memory, because one planted bug in js-yaml takes memory without limit and took the machine down when four checks could each use 4 GB.

Same start (the hand-written inputs), same 2,213 planted bugs, 4 cores:

| | First version | Second version |
|---|---|---|
| Time | 20 min 48 s | 13 min 10 s |
| Refused by the original inputs | 1,351 | 1,363 |
| Shown by an input Mob found | 197 (175 inputs added) | 219 (102 inputs added) |
| Refused after recording again | 1,548 | 1,582 |
| Probably change nothing | 665 | 631 |

The `Number()` commit is refused again, by the found input `-0x4`.

