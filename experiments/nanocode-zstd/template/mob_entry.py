# What Mob checks: for one input, what nanocode-zstd gives. Agents may not
# change this file (mob.config.mjs protects it).
#
# check(op, file, options):
#   decode:   decompress a corpus frame, pushed in pieces of `chunk` bytes
#             (0: all at once), with the given decoder options
#   compress: compress part of a corpus file at a level, with or without one
#             of nanocode's session dictionaries
#   header:   parse a frame header (and optionally a block header)
# The output is "ok <length> <sha256>" of the result, or "error <Kind>" with
# the nanocode_zstd::Error variant. Corpus files are read once, at import, so
# only nanocode-zstd's work is timed.
import hashlib
import os

import nzstd

HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS = os.path.join(HERE, "corpus")
FILES = {}
SKIP = ("inputs.json", "expected.json", "baseline.json", "frames.json")
for name in sorted(os.listdir(CORPUS)):
    if name in SKIP:
        continue
    with open(os.path.join(CORPUS, name), "rb") as f:
        FILES[name] = f.read()


def result(error, data):
    if error is not None:
        return "error " + error
    return "ok %d %s" % (len(data), hashlib.sha256(data).hexdigest())


def check(op, file, o):
    data = FILES[file]
    start = o.get("start", 0)
    end = len(data) if o.get("end") is None else o["end"]
    if op == "decode":
        flips = [tuple(f) for f in o.get("flips", [])]
        return result(*nzstd.decode(data, start, end, flips, o.get("chunk", 0), o.get("drain", -1), o.get("window"),
                                    o.get("max_output"), o.get("verify"), o.get("single"), o.get("dict", "")))
    if op == "compress":
        return result(*nzstd.compress(data, start, end, o["level"], o.get("dict", "")))
    if op == "header":
        return nzstd.header(data, start, end, o.get("block_at"))
    raise ValueError("unknown op " + op)
