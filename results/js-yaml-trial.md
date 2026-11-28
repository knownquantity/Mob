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

## The fix: `mob init` now tests its own inputs

`mob init` now plants 40 bugs like these in the code the inputs ran (read from V8 coverage of the recording run). It reports each one the recorded outputs miss, with its file and line, plus every function no input ran. On js-yaml it took 51 seconds and reported:

- 32 of 40 planted bugs caught.
- Missed: `lib/type/int.js:115  || → &&   if (ch === '-' || ch === '+') {`. That is the sign handling the `Number()` bug broke.
- Never run: 15 functions, including `binary`, `octal` and `hexadecimal` in `lib/type/int.js`.

Acting on it took one added input, `a: -0x1F\nb: +0b11\nc: -0o17\nd: +42\ne: -0\nf: -1_000`. After `mob init --force`, the same `Number()` commit is refused for changing an output:

```
WOULD BE REFUSED (changed-output): 1 recorded output(s) differ
first difference: input #61 "a: -0x1F\nb: +0b11\nc: -0o17\nd: +42\ne: -0\nf: -1_000"
  expected: ... ["a",-31],["b",3],["c",-15] ...
  got:      ... ["a",{"$":"NaN"}],["b",{"$":"NaN"}],["c",{"$":"NaN"}] ...
```

Before the new input, the same commit passed the output check and was refused only as not faster (0.997×).
