# Stockfish in TypeScript: feasibility and plan

Date: 2026-11-28. Target: **Stockfish 19** (tag `sf_19`, commit `edb0d9db6731`, released 2026-09-05).

## Short answer

Yes, it is feasible, and Mob can prove the port matches the original. Stockfish is deterministic when it runs on one thread with a fixed hash size. A build with no SIMD at all (`ARCH=general-64`) gives exactly the same perft counts, search results, and `bench` number as the AVX2 build. So an ordinary integer TypeScript port can match exactly, and the hard SIMD code doesn't need to be copied. Nobody seems to have done a hand-written TS/JS port of NNUE Stockfish yet. The biggest risk is the last step: the full `bench` number only matches if every search heuristic, history table, and hash-table detail is identical.

Estimate: about **5–8 nights** for a 20-agent swarm. That is about 600–1,000 agent-hours on a cheap model. We get perft quickly (nights 1–2), exact evaluation by about night 3–4, and the bench match is the last and least certain step.

## 1. Size

I built the source in its own new directory from a shallow clone of the release tag, using `make -j4 build ARCH=x86-64-avx2`. `make` downloads the network from `tests.stockfishchess.org`. A second copy in its own directory was built with `ARCH=general-64` (scalar, no SIMD). Line counts come from a small counting script from the planning session. "code" means lines that are not blank and not only comments.

| Area | Files | Physical lines | Code lines | Port? |
|---|---|---:|---:|---|
| Board + move generation | types, bitboard, attacks, position, movegen, perft | 3,935 | 2,550 | yes |
| Search | search, movepick, history, tt, timeman, thread, score | 5,097 | 3,161 | yes (single thread) |
| Evaluation / NNUE | evaluate, nnue/** | 5,840 | 4,085 | yes (scalar paths only, much smaller) |
| UCI / engine | uci, ucioption, engine, main | 1,715 | 1,179 | yes |
| Tools | benchmark, tune, misc | 2,130 | 1,520 | benchmark + small part of misc |
| Platform | memory, numa, shm, universal/* | 4,079 | 2,785 | no (replace with ~100 lines) |
| Syzygy tablebases | syzygy/tbprobe | 2,053 | 1,233 | no (not used by bench) |
| incbin (third party) | incbin.h | 475 | 239 | no |
| **Total** | | **25,324** | **16,752** | **~11–12k code lines to port** |

A large part of the NNUE line count is `#if` branches for AVX-512, AVX2, SSE, NEON, WASM, LoongArch and RISC-V. The port needs only the scalar version of each.

**The network file.** `nn-1a298aa575a0.nnue` is **98,511,183 bytes (94 MiB)**. Its sha256 is `1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2`, and the first 12 hex digits are the file name. It holds the trained weights, stored as `COMPRESSED_LEB128` (109 MiB once loaded). Stockfish reports the network shape as `(86896, 1024, 32, 32, 1)`. Its input features are king–piece squares (HalfKAv2_hm), "full threats" (59,808 features), and pawn pairs (PP_3Wide). Those features feed a 1024-wide int16 accumulator per side, then 8 layer stacks of 1024→32→32→1 int8/int32 layers with ReLU and squared ReLU, plus 8 PSQT buckets. The C++ release binary embeds the file, making it 99 MB. The TS port should load it at startup and check the sha256.

## 2. Judge and score ladder

### All stages are deterministic (measured)

I wrote a small UCI driver, [`experiments/stockfish/judge.mjs`](judge.mjs). It sends only UCI text over stdin/stdout, so it works the same for a C++ or TS engine. It runs perft, then for each of the 49 bench positions it runs `eval` and `go depth 10` (after `ucinewgame`), and finally `bench`. Threads are 1 and Hash is 16.

```
node experiments/stockfish/judge.mjs <engine> bench-fens.txt --depth=10 > run.json
```

| Run | sha256 of the full JSON output |
|---|---|
| AVX2 build, run 1 | `48855afa…3785d` |
| AVX2 build, run 2 | `48855afa…3785d` |
| Scalar `general-64` build (no SIMD) | `48855afa…3785d` |

All three are identical, including every node count, best move, score, PV, NNUE value, and bench. **The scalar build matches the SIMD build exactly.** This is the key fact behind the whole plan.

Counter-check: with 2 threads, `bench 16 2 13` gave 4,465,020, then 4,908,482, then 3,915,043 nodes on three runs. Multi-threaded search is not deterministic, so the judge must use Threads=1. Hash size also changes the result: `bench 64 1 13` gave 2,586,078, not 2,497,913. So Hash is fixed at 16.

One gotcha I hit: `quit` sent right after `go` stops the search (`bestmove a2a3`, 0 nodes). The judge must wait for `bestmove` before it sends anything else. The driver does that.

### Stage A: perft (move generation)

```
$ printf 'position fen r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1\ngo perft 4\n' | ./stockfish
...
Nodes searched: 4085603
```

These are the published chessprogramming.org results, and the C++ build matches all six:

| Position | Depth | Stockfish 19 | Published |
|---|---:|---:|---:|
| startpos | 5 | 4,865,609 | 4,865,609 |
| Kiwipete | 4 | 4,085,603 | 4,085,603 |
| Position 3 | 6 | 11,030,083 | 11,030,083 |
| Position 4 | 5 | 15,833,292 | 15,833,292 |
| Position 5 | 4 | 2,103,487 | 2,103,487 |
| Position 6 | 4 | 3,894,594 | 3,894,594 |

(My first run used a wrong FEN for position 6, missing a black bishop, and got 3,065,277. Checking against the published page caught it, so a mismatch here does catch real errors.) `go perft N` also prints the count after each root move ("divide"). That tells an agent which move is wrong.

### Stage B: static evaluation (NNUE)

```
$ printf 'position startpos moves e2e4 e7e5\neval\n' | ./stockfish
NNUE evaluation          +19 (side to move, internal units)
Final evaluation      +0.08 (white side) [with scaled NNUE, ...]
```

The value in internal units is an exact integer. On the 49 bench positions, for example: startpos −1, Kiwipete −560, position 3 +157.

### Stage C: fixed-depth search

```
setoption name Threads value 1
setoption name Hash value 16
ucinewgame
position startpos
go depth 10
→ info depth 1  ... score cp 30 nodes 20   pv d2d4
→ info depth 5  ... score cp 19 nodes 1692 pv e2e4 c7c6 g1f3 ...
→ info depth 10 ... score cp 31 nodes 5728 pv e2e4 c7c5 g1f3 ...
→ bestmove e2e4 ponder c7c5
```

Over the 49 positions at depth 10 the total is 499,639 nodes. Every `info depth d` line gives a checkpoint (depth, score, nodes, PV), so each position gives up to 13 small steps.

### Stage D: bench signature

```
$ ./stockfish bench
Nodes searched  : 2497913
```

This matches the `Bench: 2497913` line in the release commit message. Bench runs the same 49 positions plus 2 Chess960 positions at depth 13 with Hash 16 and 1 thread, and it does *not* clear the hash between positions. So bench also checks how state carries from one position to the next. Time: 3.3 s with AVX2, 23.4 s with the scalar build.

### Proposed score (only ever goes up)

The score is a list of numbers compared in order. The gate accepts a change only if the score is ≥ the old score **and** every checkpoint that passed before still passes:

1. **Perft**: matched (position, depth) pairs, e.g. 6 positions × depths 1..N plus about 100 more FENs that have castling, en passant, promotion, and Chess960. Weight 0–25%.
2. **Eval**: number of positions whose `eval` internal value matches exactly (bench positions plus about 500 positions from games). 25–50%.
3. **Search**: matched `(position, depth, nodes, score, bestmove)` checkpoints, climbing depth 1→13 across the 49 positions (637 checkpoints). 50–95%. Nodes at depth d can only match if everything below it matches, so this gives a smooth signal.
4. **Bench**: exact 2,497,913. 100%.

Shown to the owner as one percentage: "62% of checkpoints match the original".

**Cross-language comparison.** The C++ original is deterministic, so its fingerprint is computed **once** and stored as the expected JSON. The gate doesn't need C++ installed for each change. It runs the TS engine through the same UCI driver and compares normalized JSON, dropping only the `time` and `nps` fields, which depend on the clock. Comparing over UCI means the gate never links or imports the port. Mob just spawns two programs and compares their text.

**Hidden final judge.** Agents see the 49 bench positions and the 6 perft positions. Kept hidden: a second set of perft positions, 300 positions from real games searched to depths 1–12, a different hash size (e.g. 32), and the full bench number. A port that hard-codes the visible answers passes the visible set but fails the hidden one.

## 3. Hard parts and what to do about them

**NNUE in TypeScript.** Port the *scalar* code paths, not the SIMD ones. The measured AVX2 = scalar match shows they give the same integers, because the network was quantized so that int16 sums never saturate. Use `Int16Array` for the accumulators and `Int8Array`/`Int32Array` for the layers. Use `Math.imul` and `| 0` for 32-bit products and sums, and write C++ integer division as `Math.trunc` (toward zero, not floor). The only 64-bit maths in evaluation are `fwdOut * 9600 / 16384` and the material/optimism blend. Those values stay below 2^53, so plain JS numbers are exact. Loading the network means a LEB128 decoder and the same permutation the C++ applies after reading, which needs care. The checkpoint is Stage B, which gives exact integers to compare, so one mistake shows up right away. Optional later: WebAssembly SIMD *is not* the port. Keep the port hand-written TS.

**64-bit bitboards.** I measured a typical inner loop (and/or/shift, pop lowest bit) 2 million times on Node 26 (a scratch script from the planning session, not in this repo). Both versions give the same checksum:

| Version | Time |
|---|---:|
| BigInt | 2,749–2,819 ms |
| Two 32-bit numbers (`hi`, `lo`) | 43–45 ms |

**Pairs of 32-bit numbers are about 60× faster.** BigInt values are heap objects, and every operation allocates. The existing TS "stockfish-ts" (below) uses BigInt and is very slow. Recommendation: store bitboards as `hi`/`lo` in typed arrays or returned pairs, count bits with `Math.clz32`, and use the same 64-bit magic multiplication for sliders. Two places need real 64-bit maths and should get one small tested helper each: magic index (`(occ & mask) * magic >> shift`; a PEXT-free version on 32-bit halves is possible too) and the hash-table index `mul_hi64(key, clusterCount)`. Zobrist keys come from Stockfish's `PRNG` (xorshift × 2685821657736338717). The TS must reproduce it bit-for-bit, or the hash table and keys differ. BigInt is fine there because it only runs at startup. A fair speed guess for the TS port is 20–60k nodes/s, versus 107k for scalar C++ here. That puts bench at roughly 40–120 s and the 49-position depth-10 run under 30 s, which is fine for a gate.

**Threads.** Don't port Lazy SMP for matching. With more than one thread the result changes on every run (measured above), so it can never be judged exactly. The port runs one search thread and accepts the `Threads` option but caps it at 1. Workers can come later as a speed feature, judged only by "doesn't lose strength", not by an exact match.

**Other exact-match traps found in the source:** `search.cpp` uses `double` only in time management, which isn't used at fixed depth, so it is safe. History tables are int16 with clamped "gravity" updates, which need exact overflow behaviour (`Int16Array` gives it). The hash table must keep the same cluster layout and replacement rules, and `hashfull` is visible in output. The `rule50` damping and `std::clamp` must use the same integer division. The two Chess960 bench positions need Chess960 castling.

## 4. Licensing

Stockfish is **GPL-3.0-or-later**. A TS translation is a derivative work, so:

- The port must be **GPL-3.0** too, in its own repo (e.g. `knownquantity/stockfish-ts`), with `Copying.txt`, the `AUTHORS` file, the original copyright notices kept in each file, and a note saying it was translated from Stockfish 19. Anyone who gets it must be able to get the full source.
- The network file is distributed by the Stockfish project and trained on Lc0 data under the ODbL. Keep it out of git (it is 94 MiB, near GitHub's 100 MB limit). Download it with a script that checks the sha256, the same way Stockfish's `net.sh` does, and link the source.
- **Mob stays MIT.** Mob only starts the engine as a separate program and talks to it over stdin/stdout. Separate programs that talk this way don't make Mob a derivative work. Rule for the swarm: no Stockfish code or data (including the bench FEN list from `benchmark.cpp`) goes into the Mob repo. The judge script and the stored expected outputs that come from Stockfish live in the GPL repo. Mob's own driver, runner, and gate code stay MIT.
- This is the usual reading of the GPL, not legal advice.

## 5. Prior art

I searched GitHub repositories and npm. Web search was unavailable today because of account usage limits, so I used the GitHub and npm search APIs with curl.

- **stockfish.js** (nmrugg, 1,232★), **lichess-org/stockfish.js** / **stockfish-web**, npm `stockfish`, `stockfish.wasm`: all are the C++ **compiled** to WASM/JS with Emscripten. Not hand-written.
- **PauloIVM/stockfish-ts**: a small teaching rewrite (one commit, June 2026). The README says it uses BigInt bitboards and "classical evaluation with piece-square tables", with **no NNUE**, so it doesn't match Stockfish's output.
- **lozza** (op12no2): a hand-written JS engine with its own network. It is a separate engine, not a Stockfish port.
- Searches for "stockfish port typescript", "stockfish nnue typescript", and "stockfish rewrite javascript" found no others.

As far as these searches can tell, **no hand-written TS/JS port of modern NNUE Stockfish exists**, and none claims a bench match. That makes it a real first, if we can show it.

## 6. Plan

### What Mob needs to add

1. **Cross-language runner.** A command such as `mob judge uci --engine "<cmd>" --suite <file>`. It starts any program, talks UCI, waits for `bestmove`/`readyok` correctly, has a timeout per command, normalizes the output (drops `time`/`nps`), and writes JSON checkpoints. The prototype is `experiments/stockfish/judge.mjs` (~70 lines).
2. **Climbing score with no regressions.** The gate stores the set of passing checkpoint IDs for `main`. A change lands only if the new set contains the old set and the weighted score doesn't drop. This is the same rule as the commonmark run, but with checkpoints instead of tests.
3. **Stored expected outputs plus a hidden suite.** Expected JSON is computed once from the C++ build and committed in the GPL repo. The hidden suite stays on the gate machine.
4. **Work splitting by first failing checkpoint.** The gate reports "first mismatch: Kiwipete perft 3, move e5f7: 41 vs 42" or "eval differs on position 17: −560 vs −548". Agents pick the lowest failing item. This is what keeps 20 agents from all working on the same thing.
5. **Speed limits per check.** Perft and eval take seconds, depth-10 search takes under 30 s, and bench runs only for nightly and final checks.

### Milestones

| # | Milestone | Done when | Agent-hours | Night |
|---|---|---|---:|---|
| M0 | Repo, license, net download, Mob runner + score, C++ expected outputs | Judge gives 0% on an empty engine, and 100% on the C++ engine | 20–40 | 1 |
| M1 | Types, 32-bit-pair bitboards, magics, Zobrist PRNG, position, move generation, perft, Chess960 | 100% perft, visible and hidden | 100–150 | 1–2 |
| M2 | NNUE loading, feature sets (HalfKAv2_hm, FullThreats, PP_3Wide), accumulator with incremental updates, layers, `evaluate()` blend | 100% exact `eval` on about 550 positions | 150–250 | 2–4 |
| M3 | Hash table, move picker, history tables, search (PVS, null move, LMR, singular extensions, qsearch), iterative deepening info output | Search checkpoints climb to depth 10 on all 49 positions | 250–400 | 3–6 |
| M4 | Depth 11–13, state carried across positions, `bench` command | `bench` = 2,497,913, plus the hidden suite | 80–200 | 6–8 |

**Total: about 600–1,000 agent-hours, which is 5–8 nights for 20 agents at about 6 effective hours each.** Cost on a cheap model: the hillclimb runs used about 0.5M tokens for 300 candidates. A port is much bigger, maybe 2–5 billion tokens in all. At cheap-model prices that is in the low hundreds to about $1,500. This is a rough range, not a measurement.

### Risks

- **Biggest risk: bench is the last 5% and could stall.** One wrong rounding in a history update, or one different hash replacement rule, changes node counts only from depth 9 or 10 on. Agents can still find these because the depth-by-depth checkpoints show the first depth where counts differ. But on a cheap model this may need a stronger model, or a person, for the last few bugs. Fallback showcase if it stalls: "100% perft, 100% exact NNUE evaluation, search identical to depth N on all positions". That is still proven and still a first.
- The NNUE layout (permutation after loading, three feature sets, threat features) is the most complex code and needs careful reading. The exact-eval checkpoint catches mistakes fast.
- Speed: a slow TS port makes gate runs slow. Keep bench out of the per-change gate.
- Network file size (94 MiB) in CI and in memory: load it once per process and cache the download.
- License mistakes, if code or FENs leak into the MIT repo. Enforce it with a check in Mob's CI.

## Evidence files

- Build directories (untrusted source, outside the repo, from the planning session): an AVX2 build and a general-64 build of the release tag.
- Judge prototype: [`experiments/stockfish/judge.mjs`](judge.mjs). The bench FEN list is GPL data from Stockfish's `benchmark.cpp` and is not committed; extract it from the source when setting up the run.
- The line counter and bitboard benchmark were scratch scripts from the planning session and are not in this repo.
