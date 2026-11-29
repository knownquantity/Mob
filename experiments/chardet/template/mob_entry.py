# What Mob checks: for one input, chardet's answer four ways. Agents may not
# change this file (mob.config.mjs protects it).
#
# Each input is one byte string written as a JSON string, one character per
# byte. A character past U+00FF (only Mob's self-test search makes those)
# stands for its UTF-8 bytes.
import chardet
from chardet.enums import EncodingEra


def to_bytes(text):
    if max(text, default="\0") <= "\xff":
        return text.encode("latin-1")
    return b"".join(c.encode("latin-1") if c <= "\xff" else c.encode("utf-8") for c in text)


def check(text):
    data = to_bytes(text)
    # Streaming: three uneven pieces into a detector that stops at 4,096 bytes.
    stream = chardet.UniversalDetector(max_bytes=4096, prefer_superset=True)
    done = []
    for piece in (data[: len(data) // 5], data[len(data) // 5 : len(data) // 2], data[len(data) // 2 :]):
        stream.feed(piece)
        done.append(stream.done)
    return {
        "detect": chardet.detect(data),
        "all": chardet.detect_all(data, ignore_threshold=True),
        "web": chardet.detect(data, encoding_era=EncodingEra.MODERN_WEB, prefer_superset=True, compat_names=False),
        "stream": [done, stream.close()],
    }
