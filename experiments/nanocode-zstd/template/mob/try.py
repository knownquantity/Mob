# Runs every recorded input against the build in this folder and compares it
# with the answers the original crate gave (corpus/expected.json), the same
# answers the gate checks. With --bench it also times them and compares with
# the original's timings (corpus/baseline.json). The gate is the authority: it
# times against main, on its own cores, and needs two agreeing runs.
#
#   python3 mob/try.py                 check every input
#   python3 mob/try.py --bench         check every input, then time it
#   python3 mob/try.py --only=decode   only inputs of one kind
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
import mob_entry  # noqa: E402

corpus = os.path.join(ROOT, "corpus")
inputs = json.load(open(os.path.join(corpus, "inputs.json")))
expected = json.load(open(os.path.join(corpus, "expected.json")))
baseline = json.load(open(os.path.join(corpus, "baseline.json")))
only = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")), None)


def main():
    bench = "--bench" in sys.argv
    wrong = []
    taken = []
    per_op = {}
    for i, entry in enumerate(inputs):
        if only and entry[0] != only:
            continue
        t0 = time.perf_counter_ns()
        got = mob_entry.check(*entry)
        ms = (time.perf_counter_ns() - t0) / 1e6
        taken.append((i, ms))
        per_op[entry[0]] = per_op.get(entry[0], 0.0) + ms
        if got != expected[i]:
            wrong.append((i, entry, expected[i], got))
    checked = len(taken)
    if wrong:
        print(f"{len(wrong)} of {checked} inputs differ from the original:")
        for i, entry, want, got in wrong[:5]:
            print(f"\n  input {i}: {entry[0]} {entry[1]} {json.dumps(entry[2])[:300]}")
            print(f"    original: {want[:200]}")
            print(f"    now:      {got[:200]}")
        print("\nThe gate refuses a push that changes any answer.")
        return 1
    print(f"all {checked} recorded answers identical")
    if not bench:
        return 0
    step = baseline["step"]
    timed = sum(ms for i, ms in taken if i % step == 0)
    total = sum(ms for _, ms in taken)
    print(f"full pass {total:.1f} ms (original {baseline['full_ms']:.1f} ms)")
    print(f"gate's timing sample {timed:.1f} ms (original {baseline['timed_ms']:.1f} ms, {len([1 for i, _ in taken if i % step == 0])} inputs)")
    for op in sorted(per_op):
        print(f"  {op}: {per_op[op]:.1f} ms")
    return 0


if __name__ == "__main__":
    sys.exit(main())
