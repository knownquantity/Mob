# Classic-Mac inputs for mob.inputs.json: text with bare CR line endings in
# the Mac encodings (and in the Windows ones Mac text gets mistaken for),
# chosen because chardet 7.7.0 runs its Mac-promotion check on them, the
# path (`confusion_pair_winner`) no practice input reached when the overnight
# swarm broke it. The texts are UDHR translations (the practice source), so
# they are not hidden test files or holdout inputs; any piece that equals or
# appears inside a hidden file or a holdout input is dropped anyway.
#   python3 -I -B mac_inputs.py <work dir> <out.json>
import json
import os
import random
import sys
import xml.etree.ElementTree as ET

work, out_file = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.join(work, "original"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chardet  # noqa: E402
from chardet.pipeline import postprocess  # noqa: E402

# corpus.py's helpers, without running it.
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "corpus.py"), encoding="utf-8").read()
helpers = {"__name__": "corpus_helpers", "os": os, "ET": ET, "work": work}
exec(src[src.index("PLAIN = "):src.index("def variants(")], helpers)
exec(src[src.index("def udhr_texts("):src.index("def practice(")], helpers)
encode, cuts, udhr_texts = helpers["encode"], helpers["cuts"], helpers["udhr_texts"]

calls = []
real = postprocess.confusion_pair_winner


def counted(*args, **kwargs):
    winner = real(*args, **kwargs)
    calls.append((args[1], args[2], winner))
    return winner


postprocess.confusion_pair_winner = counted


def reaches(data):
    """The Mac-promotion comparisons chardet makes for these bytes, as mob_entry.py calls it."""
    calls.clear()
    chardet.detect(data)
    chardet.detect_all(data, ignore_threshold=True)
    chardet.detect(data, encoding_era=chardet.enums.EncodingEra.MODERN_WEB, prefer_superset=True, compat_names=False)
    return list(calls)


hidden = json.load(open(os.path.join(work, "hidden", "hidden.json")))["inputs"]
holdout = json.load(open(os.path.join(work, "holdout", "holdout.json")))["inputs"]
unseen = [x.encode("latin-1") for x in hidden + holdout]

r = random.Random(17)
texts = udhr_texts()


def mac_typography(text, r, density):
    """Plain text as a classic Mac word processor wrote it: curly quotes and
    apostrophes, bullets, dashes, the odd guillemet, ellipsis or umlauted
    loanword, on a share `density` of the lines (as in the hidden files that
    crashed: mostly ASCII with a few such bytes)."""
    marks = [lambda l: l.replace("'", "\u2019"), lambda l: "\u2022 " + l, lambda l: l.replace(" - ", " \u2014 "),
             lambda l: "\u201c" + l + "\u201d", lambda l: l.replace(". ", "\u2026 ", 1), lambda l: "\u00bb " + l,
             lambda l: l.replace(" and ", " und\u00fcber ", 1), lambda l: l + " \u00a9", lambda l: l.replace(" ", " Gr\u00f6\u00dfe ", 1)]
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if r.random() < density:
            lines[i] = r.choice(marks)(line)
    return "\n".join(lines)
ENCODINGS = ["mac-roman", "mac-iceland", "mac-turkish", "mac-latin2", "mac-croatian", "mac-romanian", "cp1252", "cp1250"]
# English and Indonesian first (the hidden files that crashed), then other
# Latin-script languages Mac text was written in.
TAGS = ["en", "id", "ms", "fr", "de", "es", "pt", "it", "nl", "sv", "da", "fi", "is", "pl", "cs", "hr", "ro", "tr", "hu", "ca", "tl", "sw"]
picked, kinds, tried = [], {}, 0
for tag in TAGS:
    for base in texts.get(tag, [])[:2]:
      for density in (0, 0.02, 0.08, 0.3):
        text = mac_typography(base, r, density).replace("\n", "\r")
        for encoding in ENCODINGS:
            data = encode(text, encoding)
            if not data or max(data) <= 0x7F:
                continue
            for piece in cuts(r, data, [300, 800, 2000, 5000]):
                tried += 1
                seen = reaches(piece)
                if not seen or any(piece in u for u in unseen):
                    continue
                # A few per language, encoding and outcome (top kept or Mac promoted).
                key = (tag, encoding, density, any(top == winner for top, _, winner in seen))
                if kinds.get(key, 0) >= 1:
                    continue
                kinds[key] = kinds.get(key, 0) + 1
                picked.append(piece)
json.dump([p.decode("latin-1") for p in picked], open(out_file, "w"))
print(json.dumps({"tried": tried, "inputs": len(picked), "bytes": sum(map(len, picked)),
                  "languages": sorted({k[0] for k in kinds}), "encodings": sorted({k[1] for k in kinds}),
                  "top kept": sum(v for k, v in kinds.items() if k[3]), "mac promoted": sum(v for k, v in kinds.items() if not k[3]), "per language": {t: sum(v for k, v in kinds.items() if k[0] == t) for t in sorted({k[0] for k in kinds})}}))
