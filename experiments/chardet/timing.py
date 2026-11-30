# Times one version of chardet on one input set, for timing.mjs.
#   python3 -I -B timing.py <tree> <inputs.json> <repeats>
# <tree> holds chardet/ (and mob_entry.py, the gate's check). Inputs are byte
# strings written one character per byte, as in the recording. Prints JSON:
# the median over the repeats of the total time of chardet.detect(data) and
# of mob_entry.check(text) (the gate's four calls) across all inputs, after
# one warm-up pass, and where chardet was loaded from.
import json
import statistics
import sys
import time

tree, inputs_file, repeats = sys.argv[1], sys.argv[2], int(sys.argv[3])
sys.path.insert(0, tree)
import chardet  # noqa: E402
import mob_entry  # noqa: E402

inputs = json.load(open(inputs_file))
if isinstance(inputs, dict):
    inputs = inputs["inputs"]
data = [mob_entry.to_bytes(x) for x in inputs]


def detect_pass():
    start = time.perf_counter()
    for d in data:
        chardet.detect(d)
    return time.perf_counter() - start


def check_pass():
    start = time.perf_counter()
    for x in inputs:
        mob_entry.check(x)
    return time.perf_counter() - start


detect_pass()
check_pass()
detect = [detect_pass() for _ in range(repeats)]
check = [check_pass() for _ in range(repeats)]
compiled = sorted(m.__name__ for m in list(sys.modules.values()) if m.__name__.startswith("chardet") and (getattr(m, "__file__", "") or "").endswith(".so"))
print(json.dumps({
    "inputs": len(data),
    "bytes": sum(len(d) for d in data),
    "detectSeconds": statistics.median(detect),
    "checkSeconds": statistics.median(check),
    "detectRuns": detect,
    "checkRuns": check,
    "compiledModules": compiled,
}))
