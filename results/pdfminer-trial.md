# Trial: Mob on pdfminer.six 20260107 (the first Python project)

pdfminer.six pulls text out of PDFs. The trial uses its release `20260107` from GitHub, its two dependencies in their own virtualenv, and its 55 sample PDFs as the recorded inputs: each input is a file name, the output is the extracted text (or the error).

```js
export default {
  language: 'python',
  python: '/path/to/venv/bin/python',
  entry: 'mob_entry.py',          // def extract(name): return extract_text(name)
  function: 'extract',
  isolate: true,
  inputs: () => pdfs('samples'),  // 55 file names
  protect: ['samples/', 'mob_entry.py']
}
```

## What the first Python run found

Running unchanged code through the gate surfaced problems before any agent pushed anything: one in pdfminer, the rest in Mob, now fixed.

1. **pdfminer carries state from one PDF to the next.** The text it extracts from `samples/nonfree/kampo.pdf` comes out three different ways depending only on which PDF the same process read just before it (for example `naacl06-shinyama.pdf` and `simple1.pdf` give one result, `nlp2004slides.pdf` another, most others a third). Clearing pdfminer's global character-map cache (`CMapDB`) does not change this, so the cause is somewhere else; it is not tracked down yet. Mob's check runs the inputs forward and then backward to catch exactly this, and it did.
   - Mob now checks, before turning the gate on, that the unchanged code repeats its own outputs in both orders, and stops with the input that does not, instead of refusing agents' changes at random later.
   - New setting `isolate: true` (Python) runs each input in a fresh process. pdfminer uses it.
2. **Line tracking changed pdfminer's output.** With Python's line coverage on, the same PDF gave different text. Mob now records outputs with tracking off and collects coverage in a separate run.
3. **Outputs that contain the code's own folder.** An error such as "No such file or directory: '/…/trees/<commit>/samples/x.pdf'" names the folder each version runs from, so every version looked different. Mob now shows `<tree>` in place of that folder in every output (JavaScript and Python).
4. **Memory** (found on js-yaml the same night). A planted bug can take memory without limit. Each self-test check now gets an equal share of 60% of the machine's memory; Python processes get the same cap.

## Self-test

A random sample of 400 of the 3,980 places a bug fits (each check starts a fresh Python process per PDF, so all 3,980 would take hours on 4 cores), with a short search budget. 19 minutes on 4 cores.

| | Count |
|---|---|
| Planted (sample) | 400 |
| Refused by the 55 sample PDFs | 152 (38%) |
| Got past them, search found an input | 0 |
| Got past them, no input Mob tried shows a difference | 248 |
| … of those, in code no sample PDF runs | 158 |
| Functions no sample PDF runs | 253 |

Timing works: the unchanged code against itself measured 0.993×, one pass 6.3 s.

**What this says:** pdfminer's own 55 sample PDFs are a weak answer key. Whole parts of the library (the CCITT fax decoder, ASCII85 and hex decoding, many font paths) never run on them, so a swarm could break those parts and Mob would let it land. The self-test says so, file by file, before the gate is turned on.

**Why the search found nothing:** the inputs are file names. Changing a name a little only gives "file not found" on both sides. To let the search work, the inputs would have to be the PDF bytes themselves. Next steps: support binary inputs, and add a larger PDF set (for example from pdf.js's or PDFium's test corpora) before a swarm run on pdfminer.

**No swarm has run on pdfminer yet.** This trial shows the Python runner, the sandbox and the self-test working on a real library, and what its answer key is missing.
