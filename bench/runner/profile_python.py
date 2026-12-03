# Runs inside the sandbox (see profile.mjs): profiles a Python tree on a
# sample of the recorded inputs with cProfile and writes the top functions by
# self time.
# Usage: python3 -I -B profile_python.py <tree> <entry> <function> <inputs.json> <out.json> <sample> <top>
import cProfile
import importlib.util
import json
import os
import pstats
import sys
import time

tree, entry, function, inputs_file, out, sample, top = sys.argv[1:8]
sys.path.insert(0, tree)
os.chdir(tree)
spec = importlib.util.spec_from_file_location("mob_entry", os.path.join(tree, entry))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
run = getattr(module, function)
inputs = json.load(open(inputs_file))
step = max(1, -(-len(inputs) // int(sample)))
work = inputs[::step]


def once():
    for item in work:
        try:
            run(*item) if isinstance(item, list) else run(item)
        except Exception:  # noqa: BLE001 (errors are outputs too)
            pass


once()  # warm up
profiler = cProfile.Profile()
profiler.enable()
until = time.time() + 3
while True:
    once()
    if time.time() >= until:
        break
profiler.disable()
stats = pstats.Stats(profiler).stats
total = sum(v[2] for v in stats.values()) or 1
rows = []
prefix = os.path.realpath(tree) + os.sep
for (filename, line, name), (_, _, tottime, _, _) in stats.items():
    if filename == "~":  # built-in functions, such as a regex match
        rows.append({"fn": f"{name} (built-in)", "selfPct": round(1000 * tottime / total) / 10})
        continue
    real = os.path.realpath(filename)
    if real.startswith(prefix):
        rows.append({"fn": f"{name} {real[len(prefix):]}:{line}", "selfPct": round(1000 * tottime / total) / 10})
rows.sort(key=lambda r: -r["selfPct"])
json.dump(rows[: int(top)], open(out, "w"))
