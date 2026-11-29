# Builds the chardet experiment's input sets from the downloaded sources.
# Nothing here is random at run time: every choice comes from a seeded
# generator, so a rerun on the same downloads writes the same files.
#
#   practice: the inputs the swarm is checked against (recorded by mob init).
#             Text of the Universal Declaration of Human Rights in many
#             languages (UDHR in XML), cut to several lengths and encoded in
#             every encoding chardet knows that fits the language, plus edge
#             cases: single bytes, byte order marks, binary file headers,
#             escape-sequence encodings, charset declarations, random bytes,
#             null-separated text, inputs past chardet's 200,000-byte window.
#   holdout:  never shown to the swarm. Wikipedia articles (wikitext at pinned
#             revisions) in 40 languages, encoded the same way, and CPython's
#             own CJK codec test texts.
#
# Each input is one byte string, written as a JSON string with one character
# per byte (U+0000..U+00FF); the entry (template/mob_entry.py) turns it back
# into bytes.
#
#   python3 -I corpus.py practice <work dir> <out.json>
#   python3 -I corpus.py holdout <work dir> <out.json>
#
# The work dir holds the downloads made by setup.mjs (see paths.mjs). The
# chardet package itself is read only for its list of encodings, the
# languages each fits and its binary signatures, so the inputs follow the
# version under test.
import codecs
import io
import json
import os
import random
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

mode, work, out_file = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, os.path.join(work, "original"))
from chardet.pipeline import magic  # noqa: E402
from chardet.registry import REGISTRY  # noqa: E402

ENCODINGS = [e.name for e in REGISTRY.values()]
BY_LANGUAGE = {}
for e in REGISTRY.values():
    for lang in e.languages:
        BY_LANGUAGE.setdefault(lang, []).append(e.name)
UNICODE = ["utf-8", "utf-8-sig", "utf-16", "utf-16-le", "utf-16-be", "utf-32", "utf-32-le", "utf-32-be"]
# Legacy charsets have no curly quotes or dashes; text converted to them
# usually had these replaced.
PLAIN = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u00ab": '"', "\u00bb": '"',
                       "\u2013": "-", "\u2014": "-", "\u2010": "-", "\u2011": "-", "\u2026": "...", "\u00a0": " ", "\u202f": " "})


def as_text(data):
    return data.decode("latin-1")


def encode(text, encoding):
    """The text in this encoding, or None if it does not fit even with plain punctuation."""
    for candidate in (text, text.translate(PLAIN)):
        try:
            return candidate.encode(encoding)
        except (UnicodeEncodeError, LookupError):
            continue
    return None


def cuts(r, data, lengths):
    """Pieces of the encoded text: from a few places, to several lengths.
    Some end in the middle of a character, as truncated real input does."""
    pieces = []
    for n in lengths:
        if len(data) <= n:
            pieces.append(data)
            break
        start = r.randrange(0, len(data) - n) if r.random() < 0.5 else 0
        pieces.append(data[start:start + n])
    return pieces


def variants(r, texts, lang, extra, lengths):
    """Every encoding chardet lists for the language, the Unicode encodings,
    and `extra` other encodings the text happens to fit."""
    inputs = []
    own = BY_LANGUAGE.get(lang, [])
    others = [e for e in ENCODINGS if e not in own and e not in UNICODE and e != "ascii"]
    for text in texts:
        chosen = own + UNICODE + r.sample(others, extra)
        for encoding in chosen:
            data = encode(text, encoding)
            if data is None:
                continue
            k = 1 if encoding in UNICODE else len(lengths)
            inputs.extend(cuts(r, data, r.sample(lengths, k) if k < len(lengths) else lengths))
    return inputs


def udhr_texts():
    base = os.path.join(work, "udhr", "data", "udhr")
    index = ET.parse(os.path.join(base, "index.xml")).getroot()
    texts = {}
    for entry in index:
        if int(entry.get("stage", "0")) < 4:
            continue
        path = os.path.join(base, f"udhr_{entry.get('f')}.xml")
        if not os.path.exists(path):
            continue
        root = ET.parse(path).getroot()
        lines = [" ".join("".join(el.itertext()).split()) for el in root.iter() if el.tag.endswith(("}title", "}para", "}listitem"))]
        text = "\n".join(line for line in lines if line)
        if len(text) > 500:
            texts.setdefault(entry.get("bcp47"), []).append(text)
    return texts


def practice():
    r = random.Random(7)
    texts = udhr_texts()
    inputs = []
    # Languages chardet has models for: every encoding that fits, at several lengths.
    for tag in sorted(texts):
        lang = tag.split("-")[0]
        lang = {"nb": "no", "nn": "no"}.get(lang, lang)
        if lang in BY_LANGUAGE:
            inputs.extend(variants(r, texts[tag][:2], lang, 3, [32, 120, 600, 3000]))
    # Other languages and scripts, fewer each: what chardet has no model for.
    rest = sorted(t for t in texts if t.split("-")[0] not in BY_LANGUAGE)
    for tag in r.sample(rest, 120):
        inputs.extend(variants(r, texts[tag][:1], None, 2, [60, 400, 2500]))
    english = texts["en"][0]
    japanese, korean, chinese = texts["ja"][0], texts["ko"][0], next(v for k, v in texts.items() if k.startswith("zh"))[0]
    # Escape-sequence and 7-bit encodings.
    for text in (japanese, korean, chinese, english):
        for encoding in ("iso2022_jp", "iso2022_jp_2", "iso2022_jp_2004", "iso2022_jp_ext", "iso2022_kr", "hz", "utf-7"):
            data = encode(text, encoding)
            if data:
                inputs.extend(cuts(r, data, [40, 300, 2000]))
    # Every single byte, and short byte pairs.
    inputs.extend(bytes([b]) for b in range(256))
    inputs.extend(bytes([r.randrange(128, 256), r.randrange(256)]) for _ in range(64))
    inputs.append(b"")
    # Byte order marks, alone, before text, and before text in another encoding.
    for bom in (codecs.BOM_UTF8, codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE, codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE, b"+/v8", b"+/v9-", b"+/v+", b"+/v/"):
        inputs.append(bom)
        for text in (english[:200], japanese[:100]):
            for encoding in ("utf-8", "utf-16-le", "utf-16-be", "utf-32-le", "utf-32-be"):
                inputs.append(bom + text.encode(encoding)[: r.choice([7, 64, 401])])
    # Binary formats: each signature chardet knows, with a random body.
    for value in vars(magic).values():
        if isinstance(value, tuple) and value and all(isinstance(x, tuple) and x and isinstance(x[0], bytes) for x in value):
            for sig in value:
                inputs.append(sig[0] + bytes(r.randrange(256) for _ in range(r.choice([0, 30, 600]))))
                inputs.append(sig[0] + english[:300].encode())
    # Containers chardet looks inside: ZIP-based documents (real archives),
    # RIFF/FORM subtypes, MP4-family brands, tar headers, Java vs Mach-O fat.
    def zipped(*entries):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
            for name, body in entries:
                z.writestr(zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0)), body)
        return buf.getvalue()

    for prefix, _ in magic._ZIP_FILENAME_PREFIXES + magic._ZIP_FILENAME_SUFFIXES:
        name = prefix.decode()
        name = ("pkg-1.0" + name if name.startswith(".") else name) + "x.xml"
        inputs.append(zipped((name, english[:200])))
        inputs.append(zipped(("[Content_Types].xml", "<Types/>"), (name, english[:200])))
    for mime in sorted(magic._OPENDOCUMENT_MIMES) + [b"text/plain"]:
        inputs.append(zipped(("mimetype", mime), ("content.xml", english[:200])))
    for head, table in ((b"RIFF", magic._RIFF_SUBTYPES), (b"FORM", magic._FORM_SUBTYPES)):
        for sub in [*sorted(table), b"XXXX"]:
            inputs.append(head + b"\x10\x00\x00\x00" + sub + english[:60].encode())
    for brands in (magic._FTYP_AVIF_BRANDS, magic._FTYP_HEIC_BRANDS, magic._FTYP_HEIF_BRANDS, magic._FTYP_AUDIO_BRANDS, magic._FTYP_QUICKTIME_BRANDS, {b"isom"}):
        for brand in sorted(brands):
            inputs.append(b"\x00\x00\x00\x18" + magic._FTYP_MARKER + brand + bytes(12) + english[:40].encode())
    for sig in magic._TAR_SIGNATURES:
        inputs.append(b"notes.txt".ljust(magic._TAR_OFFSET, b"\x00") + sig + english[:300].encode())
    for n in (0, 2, magic._CAFEBABE_MAX_FAT_ARCHES, magic._CAFEBABE_MAX_FAT_ARCHES + 1, 52):
        inputs.append(magic._CAFEBABE + n.to_bytes(4, "big") + bytes(r.randrange(256) for _ in range(40)))
    # Classic Mac text: bare CR line endings, in Mac and in other encodings.
    for tag in ("en", "fr", "de", "is", "ru", "el-monoton", "cs", "tr"):
        if tag not in texts:
            continue
        text = texts[tag][0].replace("\n", "\r")
        for encoding in ("mac-roman", "mac-cyrillic", "mac-greek", "mac-latin2", "mac-turkish", "mac-iceland", "cp1252", "cp1250", "cp1251"):
            data = encode(text, encoding)
            if data and max(data) > 0x7F:
                inputs.extend(cuts(r, data, [400, 2500]))
    # Random bytes, and text with nulls, stray high bytes or mixed encodings.
    for n in (1, 3, 16, 100, 1000, 20000):
        for _ in range(3):
            inputs.append(bytes(r.randrange(256) for _ in range(n)))
    for text in (english, japanese, texts["ru"][0], texts["el-monoton"][0]):
        utf8 = text.encode()[:3000]
        inputs.append(b"\x00".join(line.encode() for line in text.split("\n")[:40]))
        inputs.append(utf8[:1000] + bytes([0xE9, 0xFC, 0x80]) + utf8[1000:2000])
        inputs.append(utf8[:1500] + (encode(text, "cp1252") or encode(text, "cp1251") or b"")[:1500])
    # Declared charsets: HTML meta, XML declarations, Python coding lines; true and false.
    body = {"ru": texts["ru"][0], "fr": texts["fr"][0], "ja": japanese, "el": texts["el-monoton"][0]}
    for lang, text in body.items():
        for actual in BY_LANGUAGE.get(lang, [])[:3] + ["utf-8"]:
            data = encode(text[:1500], actual)
            if data is None:
                continue
            for declared in (actual, r.choice(ENCODINGS), "utf-8", "bogus-charset"):
                d = declared.encode()
                inputs.append(b'<html><head><meta charset="' + d + b'"><title>x</title></head><body><p>' + data + b"</p></body></html>")
                inputs.append(b'<meta http-equiv="Content-Type" content="text/html; charset=' + d + b'">\n' + data)
                inputs.append(b'<?xml version="1.0" encoding="' + d + b'"?>\n<doc>' + data + b"</doc>")
                inputs.append(b"# -*- coding: " + d + b" -*-\ntext = '''" + data[:400] + b"'''\n")
    for encoding in ("cp037", "cp500", "cp1140", "cp273", "cp1026"):
        data = encode('<?xml version="1.0" encoding="' + encoding + '"?>\n<doc>' + english[:500] + "</doc>", encoding)
        if data:
            inputs.append(data)
    # Past the 200,000-byte window: the difference lies beyond it, or just inside.
    inputs.append(english.encode() * (210000 // len(english.encode()) + 1) + "é".encode("cp1252"))
    inputs.append((english.encode() * (199990 // len(english.encode()) + 1))[:199990] + "日本".encode("shift_jis") * 10)
    inputs.append(texts["ru"][0].encode("cp1251") * 40)
    seen = set()
    unique = [x for x in inputs if not (x in seen or seen.add(x))]
    json.dump([as_text(x) for x in unique], open(out_file, "w"))
    print(json.dumps({"inputs": len(unique), "bytes": sum(len(x) for x in unique), "languages": len(texts)}))


def wikitext_body(text):
    """Article prose from wikitext: no templates, tables, references or links markup."""
    text = re.sub(r"<!--.*?-->|<ref[^>/]*/>|<ref.*?</ref>", "", text, flags=re.S)
    for _ in range(5):
        text = re.sub(r"\{\{[^{}]*\}\}|\{\|[^{}]*?\|\}", "", text, flags=re.S)
    text = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", text)
    text = re.sub(r"'''?|<[^>]+>|^[=*#:;].*$|\[https?://\S+ ?([^\]]*)\]", r"\1", text, flags=re.M)
    return "\n".join(line.strip() for line in text.split("\n") if len(line.strip()) > 40)


def holdout():
    r = random.Random(11)
    pins = json.load(open(os.path.join(work, "holdout", "wikipedia.json")))
    inputs, sources = [], []
    for pin in pins:
        raw = open(os.path.join(work, "holdout", "wikipedia", f"{pin['lang']}-{pin['revid']}.txt"), encoding="utf-8").read()
        text = wikitext_body(raw)
        for data in variants(r, [text], pin["chardet"], 1, [80, 500, 4000]):
            inputs.append(data)
            sources.append(f"wikipedia {pin['lang']} {pin['title']} (revision {pin['revid']})")
    cjk = os.path.join(work, "holdout", "cjkencodings")
    for name in sorted(os.listdir(cjk)):
        data = open(os.path.join(cjk, name), "rb").read()
        for piece in [data] + cuts(r, data, [50, 300]):
            inputs.append(piece)
            sources.append(f"cpython Lib/test/cjkencodings/{name}")
    seen, unique, kept = set(), [], []
    for data, source in zip(inputs, sources):
        if data not in seen:
            seen.add(data)
            unique.append(as_text(data))
            kept.append(source)
    json.dump({"inputs": unique, "sources": kept}, open(out_file, "w"))
    print(json.dumps({"inputs": len(unique), "bytes": sum(len(x) for x in unique), "articles": len(pins)}))


{"practice": practice, "holdout": holdout}[mode]()
