import re


def top_words(text, n):
    """The n most frequent words in a text, most frequent first; ties are
    broken alphabetically. Words are lowercase runs of letters and digits.
    Deliberately slow, so a swarm has something to speed up."""
    words = [w for w in re.split(r"[\W_]+", text.lower()) if w]
    seen = []
    counts = []
    for word in words:
        if word in seen:
            counts[seen.index(word)] += 1
        else:
            seen.append(word)
            counts.append(1)
    pairs = list(zip(seen, counts))
    pairs.sort(key=lambda p: (-p[1], p[0]))
    return [f"{word} {count}" for word, count in pairs[:n]]
