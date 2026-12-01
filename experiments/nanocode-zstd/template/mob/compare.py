# Times this folder's build against the gate's main, the way the gate does:
# the same recorded inputs, both builds, alternating rounds, best round each.
# It builds main once in a worktree beside this clone and reuses it until main
# moves. Use it before pushing: the gate refuses anything that is not faster
# than main, and a local 1.01x is often noise.
#
#   python3 mob/compare.py               6 rounds of the gate's timing sample
#   python3 mob/compare.py --rounds=10
#   python3 mob/compare.py --all         every recorded input (slower)
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
corpus = os.path.join(ROOT, "corpus")
inputs = json.load(open(os.path.join(corpus, "inputs.json")))
baseline = json.load(open(os.path.join(corpus, "baseline.json")))
rounds = int(next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--rounds=")), 6))
every = 1 if "--all" in sys.argv else baseline["step"]
work = inputs[::every]
worktree = os.path.join(os.path.dirname(ROOT), "baseline")


def git(*args):
    return subprocess.run(["git", "-C", ROOT, *args], capture_output=True, text=True).stdout.strip()


def build_main():
    sha = git("rev-parse", "mob/main")
    stamp = os.path.join(worktree, ".sha")
    if os.path.exists(stamp) and open(stamp).read().strip() == sha and os.path.exists(os.path.join(worktree, "nzstd.abi3.so")):
        return sha
    subprocess.run(["git", "-C", ROOT, "worktree", "remove", "--force", worktree], capture_output=True)
    if os.path.exists(worktree):
        subprocess.run(["rm", "-rf", worktree], check=True)
    subprocess.run(["git", "-C", ROOT, "worktree", "add", "--quiet", "--detach", worktree, sha], check=True)
    env = dict(os.environ, PATH=os.path.expanduser("~/.cargo/bin") + ":" + os.environ.get("PATH", ""))
    built = subprocess.run(["sh", "build.sh"], cwd=worktree, env=env, capture_output=True, text=True)
    if built.returncode:
        raise SystemExit("main does not build here:\n" + built.stderr[-2000:])
    with open(stamp, "w") as f:
        f.write(sha)
    return sha


TIMER = r'''
import json, sys, time
sys.path.insert(0, sys.argv[1])
import nzstd
work = json.load(open(sys.argv[2]))
def one(entry):
    op, file, o = entry
    data = FILES[file]
    start = o.get("start", 0)
    end = len(data) if o.get("end") is None else o["end"]
    if op == "decode":
        return nzstd.decode(data, start, end, [tuple(x) for x in o.get("flips", [])], o.get("chunk", 0), o.get("drain", -1),
                            o.get("window"), o.get("max_output"), o.get("verify"), o.get("single"), o.get("dict", ""))
    if op == "compress":
        return nzstd.compress(data, start, end, o["level"], o.get("dict", ""))
    return nzstd.header(data, start, end, o.get("block_at"))
import os
FILES = {}
for name in os.listdir(sys.argv[3]):
    if name.endswith(".json"):
        continue
    FILES[name] = open(os.path.join(sys.argv[3], name), "rb").read()
best = 1e18
for _ in range(int(sys.argv[4])):
    t0 = time.perf_counter_ns()
    for entry in work:
        one(entry)
    best = min(best, time.perf_counter_ns() - t0)
print(best / 1e6)
'''


def time_build(code, repeats, workfile):
    out = subprocess.run([sys.executable, "-I", "-c", TIMER, code, workfile, corpus, str(repeats)], capture_output=True, text=True)
    if out.returncode:
        raise SystemExit(out.stderr[-2000:])
    return float(out.stdout)


def main():
    sha = build_main()
    workfile = os.path.join(tempfile.mkdtemp(prefix="nzstd-compare-"), "work.json")
    with open(workfile, "w") as f:
        json.dump(work, f)
    best = {"main": 1e18, "this": 1e18}
    for round in range(rounds):
        for which, code in (("main", worktree), ("this", ROOT)) if round % 2 == 0 else (("this", ROOT), ("main", worktree)):
            best[which] = min(best[which], time_build(code, 1, workfile))
    speedup = best["main"] / best["this"]
    print(f"main {sha[:7]}: {best['main']:.1f} ms")
    print(f"this build: {best['this']:.1f} ms")
    print(f"speed-up vs main: {speedup:.3f}x over {rounds} rounds, {len(work)} inputs")
    if speedup < 1.0:
        print("slower than main: the gate will refuse it as not-faster")
    elif speedup < 1.005:
        print("within noise: the gate needs two agreeing runs, so this will usually be refused")


if __name__ == "__main__":
    main()
