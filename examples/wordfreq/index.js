// Returns the n most frequent words in a text, most frequent first; ties are
// broken alphabetically. Words are lowercase runs of letters and digits.
// Deliberately slow, so a swarm has something to speed up.
export function topWords(text, n) {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0)
  const seen = []
  const counts = []
  for (const word of words) {
    const i = seen.indexOf(word)
    if (i === -1) { seen.push(word); counts.push(1) } else counts[i] += 1
  }
  const pairs = seen.map((word, i) => [word, counts[i]])
  pairs.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return pairs.slice(0, n).map(([word, count]) => `${word} ${count}`)
}
