# Builds the corpus the gate records and the inputs it replays, for the
# nanocode-zstd experiment. Run by setup.mjs after the wrapper is built.
#
# The corpus holds what nanocode compresses (source code, session archives,
# request bodies, store pages, a binary) and frames to decode, made by C zstd
# 1.5.7 in its many option shapes and by nanocode's own encoder. Every input
# is deterministic: the synthetic data comes from a fixed seed, the frames are
# committed, and nothing depends on the clock or the machine.
#
# Usage: python3 corpus.py <target> <nanocode clone> <rust toolchain lib>
import json
import os
import random
import struct
import subprocess
import sys
import tempfile

SEED = 20261201
ZSTD = "zstd"
TIMING_MS = 250.0

target, nanocode, toolchain_lib = sys.argv[1:4]
sys.path.insert(0, target)
import nzstd  # noqa: E402
NANOCODE = subprocess.run(["git", "-C", nanocode, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
corpus = os.path.join(target, "corpus")
os.makedirs(corpus, exist_ok=True)
rng = random.Random(SEED)


def write(name, data):
    with open(os.path.join(corpus, name), "wb") as f:
        f.write(data)
    print(f"{name}: {len(data):,} bytes")
    return data


def text_of(root, rel, limit):
    parts = []
    for dirpath, dirnames, filenames in os.walk(os.path.join(root, rel)):
        dirnames.sort()
        for name in sorted(filenames):
            if name.endswith((".rs", ".toml", ".md")):
                with open(os.path.join(dirpath, name), encoding="utf-8", errors="replace") as f:
                    parts.append(f.read())
    return "\n".join(parts)[:limit].encode()


# 1. The data nanocode compresses.
source = text_of(nanocode, "crates", 12_000_000)
write("source.tar", source)
docs = text_of(nanocode, "docs", 4_000_000) + text_of(nanocode, "", 400_000)
write("docs.md", docs)

words = [w for w in source.decode("utf-8", "replace").split() if w.isalnum()][:200_000] or ["w"]
ids = ["01a1dc0f-eee5-7000-%04x-%012x" % (i % 65536, rng.getrandbits(48)) for i in range(2000)]
tools = ["read", "write", "patch", "bash", "grep", "glob", "task", "todo"]
lines = []
for i in range(60_000):
    kind = i % 5
    if kind == 0:
        record = {"type": "acquire", "state_id": rng.choice(ids), "ts": 1_765_000_000 + i, "owner": "turn-%d" % (i // 5)}
    elif kind == 1:
        record = {"type": "step", "state_id": rng.choice(ids), "step": i, "tool": rng.choice(tools), "tokens": {"in": rng.randrange(200, 9000), "out": rng.randrange(1, 900)}}
    elif kind == 2:
        body = " ".join(rng.choice(words) for _ in range(rng.randrange(8, 120)))
        record = {"type": "tool_call", "state_id": rng.choice(ids), "name": rng.choice(tools), "arguments": {"path": "crates/%s/src/%s.rs" % (rng.choice(["core", "runtime", "backends"]), rng.choice(words)), "body": body}}
    elif kind == 3:
        body = "\n".join(" ".join(rng.choice(words) for _ in range(rng.randrange(4, 24))) for _ in range(rng.randrange(1, 40)))
        record = {"type": "tool_result", "state_id": rng.choice(ids), "ok": True, "text": body}
    else:
        record = {"type": "commit", "state_id": rng.choice(ids), "sha": "%040x" % rng.getrandbits(160), "subject": " ".join(rng.choice(words) for _ in range(rng.randrange(3, 10)))}
    lines.append(json.dumps(record))
session = ("\n".join(lines) + "\n").encode()[:9_000_000]
write("session.jsonl", session)

messages = []
for i in range(400):
    body = " ".join(rng.choice(words) for _ in range(rng.randrange(40, 400)))
    messages.append({"role": "user" if i % 2 == 0 else "assistant", "content": body})
request = json.dumps({
    "model": "deepseek-v4.1-flash",
    "messages": [{"role": "system", "content": "You are nanocode. " + " ".join(rng.choice(words) for _ in range(3000))}] + messages,
    "tools": [{"type": "function", "function": {"name": name, "description": " ".join(rng.choice(words) for _ in range(200)), "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "body": {"type": "string"}}}}} for name in tools],
    "stream": True,
}).encode()
write("request.json", request)

pages = []
for i in range(1200):
    rows = ["%s\t%s" % (rng.choice(words), " ".join(rng.choice(words) for _ in range(rng.randrange(2, 30)))) for _ in range(rng.randrange(20, 60))]
    pages.append("\n".join(rows))
write("pages.txt", ("\n".join(pages)).encode()[:3_000_000])

with open(toolchain_lib, "rb") as f:
    write("binary.so", f.read(8_000_000))
write("random.bin", bytes(rng.getrandbits(8) for _ in range(2_000_000)))
write("zeros.bin", bytes(1_000_000))
write("tiny.bin", b"")
write("small.bin", b"the quick brown fox jumps over the lazy dog. " * 2)
for name in ("session.dict", "session2.dict"):
    with open(os.path.join(nanocode, "crates/integrations/store-jsonl/src", name), "rb") as f:
        write(name, f.read())

# 2. Frames. C zstd in its option shapes, then nanocode's own encoder.
frames = {}


def c_frame(data, level, flags=()):
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "in")
        dst = os.path.join(tmp, "out.zst")
        with open(src, "wb") as f:
            f.write(data)
        subprocess.run([ZSTD, "-q", "-f", "-T1", f"-{level}", *flags, "-o", dst, src], check=True)
        with open(dst, "rb") as f:
            return f.read()


def n_frame(data, level, dictionary=""):
    error, out = nzstd.compress(data, 0, len(data), level, dictionary)
    if error is not None:
        raise SystemExit(f"nanocode refused to compress {len(data)} bytes at level {level}: {error}")
    return out


def skippable(payload):
    return struct.pack("<II", 0x184D2A50, len(payload)) + payload


files = {name: open(os.path.join(corpus, name), "rb").read() for name in
         ("source.tar", "session.jsonl", "docs.md", "request.json", "pages.txt", "binary.so", "random.bin", "zeros.bin", "small.bin", "tiny.bin")}
sizes = {
    "source.tar": [1024, 8192, 65536, 262144, 1048576, 12000000],
    "session.jsonl": [1024, 8192, 65536, 262144, 1048576, 6000000],
    "docs.md": [1024, 8192, 65536, 262144],
    "request.json": [1024, 65536, 504897],
    "pages.txt": [8192, 65536, 1048576],
    "binary.so": [8192, 65536, 262144],
    "random.bin": [65536, 1048576],
    "zeros.bin": [65536, 1000000],
    "small.bin": [100],
    "tiny.bin": [0],
}
for name, cuts in sizes.items():
    data = files[name]
    for size in cuts:
        size = min(size, len(data))
        piece = data[:size]
        tag = f"{name}:{size}"
        frames[tag + ":c1"] = c_frame(piece, 1)
        frames[tag + ":c3"] = c_frame(piece, 3)
        frames[tag + ":n1"] = n_frame(piece, 1)
        frames[tag + ":n3"] = n_frame(piece, 3)
        if size <= 65_536:
            frames[tag + ":c9"] = c_frame(piece, 9)
            frames[tag + ":c19"] = c_frame(piece, 19)
            frames[tag + ":nocheck"] = c_frame(piece, 3, ["--no-check"])
            frames[tag + ":nocontent"] = c_frame(piece, 3, ["--no-content-size"])
            frames[tag + ":n2"] = n_frame(piece, 2)
            frames[tag + ":ndict"] = n_frame(piece, 1, "session2")
        if size <= 262_144:
            frames[tag + ":cdict"] = c_frame(piece, 3, ["-D", os.path.join(corpus, "session2.dict")])

small = frames[f"small.bin:{min(100, len(files['small.bin']))}:c3"]
frames["multi:two"] = small + frames[f"small.bin:{min(100, len(files['small.bin']))}:c1"]
frames["multi:skippable"] = skippable(b"mob") + small
frames["multi:emptyskip"] = skippable(b"") + small + small
frames["multi:three"] = small + skippable(b"x" * 32) + frames[f"small.bin:{min(100, len(files['small.bin']))}:n1"]
frames["multi:garbage-after"] = small + b"not a frame"

# One pack, so a corpus file's bytes are read once at import.
pack = bytearray()
index = {}
for name in sorted(frames):
    index[name] = [len(pack), len(pack) + len(frames[name])]
    pack += frames[name]
write("frames.bin", bytes(pack))
with open(os.path.join(corpus, "frames.json"), "w") as f:
    json.dump({"zstd": subprocess.run([ZSTD, "--version"], capture_output=True, text=True).stdout.strip(), "frames": index}, f, indent=1)
print(f"frames: {len(index)}, pack {len(pack):,} bytes")

# 3. The inputs.
inputs = []


def add(op, file, **options):
    inputs.append([op, file, options])


def frame_inputs(name):
    start, end = index[name]
    return dict(start=start, end=end)


def span(name):
    return index[name][1] - index[name][0]


def decode_cases(name):
    base = frame_inputs(name)
    size = span(name)
    add("decode", "frames.bin", **base, chunk=0, drain=-1)
    add("decode", "frames.bin", **base, chunk=4096, drain=-1)
    add("decode", "frames.bin", **base, chunk=1000, drain=0)
    add("decode", "frames.bin", **base, chunk=131075, drain=0)
    add("decode", "frames.bin", **base, chunk=65536, drain=8192)
    add("decode", "frames.bin", **base, chunk=0, drain=0, window=-2)
    if size <= 65_536:
        add("decode", "frames.bin", **base, chunk=7, drain=0)
        add("decode", "frames.bin", **base, chunk=1, drain=1)
        add("decode", "frames.bin", **base, chunk=0, drain=-1, verify=False)
        add("decode", "frames.bin", **base, chunk=0, drain=-1, single=True)
    if size > 65_536:
        add("decode", "frames.bin", **base, chunk=0, drain=-1, window=1 << 20)
        add("decode", "frames.bin", **base, chunk=0, drain=-1, max_output=size // 2)
        add("decode", "frames.bin", **base, chunk=0, drain=-1, max_output=size * 2)


for name in sorted(index):
    decode_cases(name)

# Corrupted and truncated frames: which input fails, and with which kind.
medium = [n for n in sorted(index) if 1024 <= span(n) <= 1_048_576]
for _ in range(260):
    name = rng.choice(medium)
    start, end = index[name]
    add("decode", "frames.bin", start=start, end=end, chunk=0, drain=-1,
        flips=[[rng.randrange(end - start), 1 << rng.randrange(8)]])
for _ in range(140):
    name = rng.choice(medium)
    start, end = index[name]
    keep = rng.randrange(1, end - start)
    add("decode", "frames.bin", start=start, end=start + keep, chunk=0, drain=-1)
    add("decode", "frames.bin", start=start, end=start + keep, chunk=4096, drain=0)
for _ in range(60):
    name = rng.choice(medium)
    start, end = index[name]
    bad = rng.randrange(4)
    add("decode", "frames.bin", start=start, end=end, chunk=0, drain=-1, flips=[[bad, 1 << rng.randrange(8)]])
for _ in range(60):
    start = rng.randrange(0, len(files["random.bin"]) - 4096)
    add("decode", "random.bin", start=start, end=start + rng.randrange(1, 4096), chunk=0, drain=-1)
add("decode", "frames.bin", **frame_inputs("session.jsonl:262144:cdict"), chunk=0, drain=-1, dict="session2")
add("decode", "frames.bin", **frame_inputs("session.jsonl:262144:cdict"), chunk=0, drain=-1)
add("decode", "frames.bin", **frame_inputs("session.jsonl:262144:cdict"), chunk=0, drain=-1, dict="session")
add("decode", "frames.bin", **frame_inputs("source.tar:65536:ndict"), chunk=0, drain=-1, dict="session2")
add("decode", "frames.bin", **frame_inputs("source.tar:65536:ndict"), chunk=0, drain=-1)
for name in ("multi:two", "multi:skippable", "multi:emptyskip", "multi:three", "multi:garbage-after"):
    add("decode", "frames.bin", **frame_inputs(name), chunk=0, drain=-1, single=True)
    add("decode", "frames.bin", **frame_inputs(name), chunk=0, drain=-1)

# Corrupted frame headers, one bit at a time: nanocode parses headers byte by
# byte (the HTTP decoder feeds them in one byte at a time), and each field it
# can reject has its own error kind.
for name in sorted(index)[:16]:
    start, end = index[name]
    for at in range(8):
        add("decode", "frames.bin", start=start, end=end, chunk=0, drain=-1, flips=[[at, 1]])
        add("decode", "frames.bin", start=start, end=end, chunk=1, drain=0, flips=[[at, 0x80]])
add("decode", "frames.bin", start=index["small.bin:90:c3"][0], end=index["small.bin:90:c3"][1], flips=[[4, 1]])

# Compress: what nanocode does with a session archive, a store page and a
# request body, at every level and with both of its dictionaries.
compress_sources = {
    "session.jsonl": [0, 4096, 65536, 262144, 1048576, 4194304, 8000000],
    "source.tar": [0, 65536, 262144, 1048576],
    "request.json": [0, 65536, 1048576],
    "pages.txt": [0, 65536, 1048576],
    "binary.so": [0, 1048576],
    "docs.md": [0, 65536],
    "random.bin": [0, 1048576],
    "zeros.bin": [0, 1000000],
    "small.bin": [0],
    "tiny.bin": [0],
}
for name, starts in compress_sources.items():
    for start in starts:
        if start >= len(files[name]):
            continue
        end = min(start + rng.choice([4096, 65536, 262144, 1048576]), len(files[name]))
        if end <= start:
            end = len(files[name])
        for level in (1, 2, 3):
            add("compress", name, start=start, end=end, level=level)
            if start == 0:
                add("compress", name, start=start, end=end, level=level, dict="session")
                add("compress", name, start=start, end=end, level=level, dict="session2")

# Whole files, as a session archive or a store file is compressed in one call.
for name, end, level, dictionary in (
    ("session.jsonl", 4_000_000, 1, ""),
    ("session.jsonl", 4_000_000, 3, ""),
    ("session.jsonl", 4_000_000, 1, "session2"),
    ("source.tar", 4_000_000, 1, ""),
    ("source.tar", 4_000_000, 3, ""),
    ("pages.txt", 3_000_000, 1, ""),
    ("docs.md", len(files["docs.md"]), 3, ""),
):
    add("compress", name, start=0, end=min(end, len(files[name])), level=level, dict=dictionary)

# Headers, as nanocode's HTTP decoder parses them.
for name in sorted(index):
    add("header", "frames.bin", **frame_inputs(name))
for name in ("multi:two", "multi:skippable"):
    add("header", "frames.bin", **frame_inputs(name), block_at=8)
add("header", "frames.bin", start=0, end=2)
add("header", "random.bin", start=0, end=64)

# 4. Order the inputs so the gate's timing sample (every 8th input) covers the
# large work, and stays near TIMING_MS a pass. Everything is checked either
# way; the order only decides what is timed.
import time  # noqa: E402

FILES = {}
for name in os.listdir(corpus):
    with open(os.path.join(corpus, name), "rb") as f:
        FILES[name] = f.read()


def run(entry):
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


costs = []
for entry in inputs:
    t0 = time.perf_counter_ns()
    try:
        run(entry)
    except Exception as error:
        raise SystemExit(f"input {entry} failed: {error}")
    costs.append((time.perf_counter_ns() - t0) / 1e6)

# The timing set: every kind of input in it, in the share its cost has in the
# whole pass, so a speed-up on the encoder counts as much as one on the decoder.
# Padding with cheap inputs keeps the sample near the gate's 100 ms floor.
n = len(inputs)
step = max(1, -(-n // 500))
slots = list(range(0, n, step))
by_op = {}
for i, entry in enumerate(inputs):
    by_op.setdefault(entry[0], []).append(i)
total_by_op = {op: sum(costs[i] for i in idx) for op, idx in by_op.items()}
chosen = []
SHARES = {"decode": 0.5, "compress": 0.4, "header": 0.1}
for op, idx in by_op.items():
    share = TIMING_MS * SHARES[op]
    affordable = sorted((i for i in idx if costs[i] <= share * 0.5), key=lambda i: costs[i], reverse=True)
    spent = 0.0
    for i in affordable:
        if spent >= share or len(chosen) >= len(slots) // 2:
            break
        chosen.append(i)
        spent += costs[i]
    if spent == 0.0:
        chosen.append(min(idx, key=lambda i: costs[i]))
picked = set(chosen)
cheap = sorted((i for i in range(n) if i not in picked), key=lambda i: costs[i])
budget = TIMING_MS - sum(costs[i] for i in chosen)
while budget > 0 and cheap:
    i = cheap.pop(0)
    chosen.append(i)
    budget -= costs[i]
while len(chosen) < len(slots) and cheap:
    chosen.append(cheap.pop(0))
chosen = chosen[: len(slots)]
rng.shuffle(chosen)
ordered = [None] * n
for slot, i in zip(slots, chosen):
    ordered[slot] = inputs[i]
picked = set(chosen)
rest = [i for i in range(n) if i not in picked]
rng.shuffle(rest)
for pos in range(n):
    if ordered[pos] is None:
        ordered[pos] = inputs[rest.pop()]

timed = sum(costs[i] for i in chosen)
timed_by_op = {}
for i in chosen:
    op = inputs[i][0]
    count, ms = timed_by_op.get(op, (0, 0.0))
    timed_by_op[op] = (count + 1, round(ms + costs[i], 1))
missing = set(by_op) - set(timed_by_op)
if missing:
    raise SystemExit(f"the timing sample has no {sorted(missing)} input; it would never be measured")
print(f"inputs: {n}, step {step}, timed sample {timed:.0f} ms ({timed_by_op}), full pass {sum(costs):.0f} ms")
with open(os.path.join(corpus, "baseline.json"), "w") as f:
    json.dump({"nanocode": NANOCODE, "full_ms": round(sum(costs), 1), "timed_ms": round(timed, 1), "step": step, "timed": timed_by_op}, f, indent=1)
with open(os.path.join(corpus, "inputs.json"), "w") as f:
    json.dump(ordered, f, separators=(",", ":"))
