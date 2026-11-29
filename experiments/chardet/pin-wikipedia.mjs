// Picks the Wikipedia half of the holdout and writes the pins to
// wikipedia-pins.json: for each of chardet's 49 languages, 3 random articles
// of at least 8,000 bytes, by revision, with the sha256 of each revision's
// wikitext. setup.mjs downloads exactly these revisions and checks them, so
// the holdout is the same on every rerun. Run once; the published pins were
// made on 2026-11-29. Usage: node experiments/chardet/pin-wikipedia.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// chardet's language codes, and the Wikipedia that writes each.
const LANGS = ['ar', 'be', 'bg', 'br', 'cs', 'cy', 'da', 'de', 'el', 'en', 'eo', 'es', 'et', 'fa', 'fi', 'fr', 'ga', 'gd', 'he', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'kk', 'ko', 'lt', 'lv', 'mk', 'ms', 'mt', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'tg', 'th', 'tr', 'uk', 'ur', 'vi', 'zh']
const UA = { 'user-agent': 'MobChardetSetup/1.0 (https://github.com/knownquantity/Mob)' }
const PER = 3
const api = async (lang, params) => (await (await fetch(`https://${lang}.wikipedia.org/w/api.php?format=json&formatversion=2&${new URLSearchParams(params)}`, { headers: UA })).json())

const pins = []
for (const lang of LANGS) {
  const got = []
  for (let tries = 0; got.length < PER && tries < 10; tries++) {
    const r = await api(lang, { action: 'query', generator: 'random', grnnamespace: 0, grnlimit: 20, prop: 'revisions', rvprop: 'ids|size' })
    for (const page of r.query?.pages ?? []) {
      const rev = page.revisions?.[0]
      if (got.length < PER && rev && rev.size >= 8000 && !got.some((g) => g.title === page.title)) got.push({ title: page.title, revid: rev.revid })
    }
  }
  for (const g of got) {
    const res = await fetch(`https://${lang}.wikipedia.org/w/index.php?oldid=${g.revid}&action=raw`, { headers: UA })
    const text = Buffer.from(await res.arrayBuffer())
    pins.push({ lang, chardet: lang, title: g.title, revid: g.revid, bytes: text.length, sha256: createHash('sha256').update(text).digest('hex') })
  }
  console.log(lang, got.length)
}
fs.writeFileSync(path.join(HERE, 'wikipedia-pins.json'), JSON.stringify(pins, null, 1) + '\n')
console.log(`${pins.length} articles pinned`)
