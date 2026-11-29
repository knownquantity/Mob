# Push-to-main (DeepSeek and GLM-5.3 runs): follow-up analyses

Both analyses ran after the DeepSeek run ended. They used the non-timing cores 0–4 only and made no model calls. The GLM-5.3 run was running at the same time and was not changed. Scripts: `bench/pushmain/analysis-tests.mjs` and `bench/pushmain/analysis-speed.mjs`. Data: `deepseek-v4.1-flash.json` under `followUpAnalysis`.

## 1. Would the project's own tests have caught Mob's refusals?

Method: there were 122 changes that Mob refused for changing recorded output. Each one was applied, in a separate copy, to the main it was checked against. Then the official commonmark.js suite was run on it: 652 spec examples, 15 smart-punctuation and 32 regression tests. Changes that passed the whole suite were also compared with that main on all 10,013 real-world holdout documents, in the same four settings the recording uses.

| | Changes |
|---|---:|
| Refused for changing output | 122 |
| No longer apply (skipped) | 0 |
| Caught by the official tests too | 93 |
| **Passed every official test** | **29** |
| …and also change output on real documents | 26 |
| …of those, change plain HTML or smart-punctuation output | 6 |
| …of those, change only XML output or source-position attributes | 20 |
| …and change nothing on real documents (only generated edge cases, for example CR line endings) | 3 |

So 29 of the 122 bad changes (24%) would have passed the official tests and reached main without Mob. The official suite checks only plain HTML without source positions, so it can't see the 20 changes that only break XML or source positions. The 6 that change ordinary HTML on real documents are real bugs that it missed.

Examples the official tests missed, from real READMEs:

- **Change 1208 (HTML escaping).** In the input `` `<proto` - set protocol ``, the original outputs `<code>&lt;proto</code>`. The change outputs `<code><proto</code>`: a raw `<` gets into the HTML, which is broken markup and can be unsafe. Seen in `trimstray/the-book-of-secret-knowledge`, in 24 documents.
- **Change 306 (list parsing).** In `sindresorhus/awesome`, a list item such as `- [Cross-Platform](…) - Writing cross-platform code on Node.js.` comes out as the original's `<li><a href=…>Cross-Platform</a> …`. The change outputs a literal `- <a href=…>Cross-Platform</a> …`, so the bullet list breaks. Seen in 35 documents; change 678 does the same in 33.
- **Change 1496 (quote escaping).** The text `If attestation says "Verification succeeded"` comes out as the original's `&quot;Verification succeeded&quot;`. The change outputs raw `"Verification succeeded"`, unescaped. Seen in `NousResearch/hermes-agent`, among 87 documents.
- **Change 719 (smart punctuation).** `--` should become an en dash `–`, but the change leaves it as `--`.

The reverse direction: none of the 122 refusals was caught by the official tests but missed by the recorded set, by construction, since all 122 were refused because the recorded set caught them. Every one of the 41 landed changes passed the recorded set, and the official suite also passes on every one of the 41 mains they produced. So the recorded set let through nothing the official tests would catch.

## 2. Speed context

The parsers are the original commonmark.js 0.31.2, the DeepSeek final main, markdown-it 15.0.3 (commonmark preset) and marked 18.3.0 (defaults). markdown-it and marked were downloaded into their own new folder and run under Node's file sandbox. Their HTML output differs from commonmark.js, so this compares speed only.

Method: the same noise-aware method as the gate. In each of 11 samples, every document is rendered by all four parsers, with the order rotated per document. The table reports the median of the paired speed ratios against the original, with a 95% lower bound, from two runs per set. The runs used the shared cores 0–4, not the dedicated timing cores, so treat the numbers as about ±3%. Timing each parser on its own gave the same picture.

Speed relative to the original commonmark.js (higher is faster):

| Parser | Recorded set (1,016 generated docs) | Real-world holdout (10,013 docs) |
|---|---:|---:|
| commonmark.js, original | 1.00× | 1.00× |
| **commonmark.js, DeepSeek final** | **2.39–2.43×** | **2.00–2.02×** |
| markdown-it 15.0.3 | 0.53× | 0.51× |
| marked 18.3.0 | 0.43× | 0.54× |

Timed alone on the holdout (best of 7 passes):

| Parser | Time |
|---|---:|
| original | 2,027 ms |
| DeepSeek final | 1,011 ms |
| markdown-it | 4,520 ms |
| marked | 4,311 ms |

In this setup the original commonmark.js was already about twice as fast as markdown-it and marked. Section 4 checks this again and explains the markdown-it part: it holds for the markdown-it package people install today (15.x), but not for markdown-it's own code. The swarm's version is about 4 times as fast as either on real documents. These figures are for this machine, Node 26, and these documents and settings. Published benchmarks on other inputs may differ.

## 3. GLM-5.3 run: would the official tests have caught Mob's refusals?

This ran while the GLM run was paused at 69 landed changes. It used the same method as section 1, on cores 0–4, with no model calls. The GLM run's state, gate, data and scheduled resume were not changed. Data: `followUpAnalysis.officialTestsVsRecordedGlm` in `deepseek-v4.1-flash.json`.

| | DeepSeek | GLM-5.3 |
|---|---:|---:|
| Refused for changing output | 122 | 197 |
| No longer apply (skipped) | 0 | 0 |
| Caught by the official tests too | 93 | 158 |
| **Passed every official test** | **29** | **39** |
| …and also change output on real documents | 26 | 34 |
| …of those, change ordinary HTML or smart-punctuation output | 6 | 11 |
| …of those, change only XML output or source-position attributes | 20 | 23 |
| …and change nothing on real documents | 3 | 5 |
| Landed mains that fail an official test | 0 of 41 | 0 of 69 |

So 39 of GLM's 197 bad changes (20%) would have passed the official tests. Examples from real READMEs that the official tests missed:

- **Change 853 (bold text).** In `msitarzewski/agency-agents`, the original turns `**🎭 The Agency: Your AI Dream Team Awaits 🎭**` into bold text. The change leaves the two stars as plain text. It changes 147 real documents.
- **Change 109 (links inside tables).** In `public-apis/public-apis`, the original makes `[Numverify](https://numverify.com/...)` a link. The change leaves it as raw text with the brackets. It changes 27 documents.
- **Change 8 (line endings).** In `massgravel/Microsoft-Activation-Scripts`, a file with Windows line endings comes out with stray carriage-return characters in the HTML. It changes 44 documents.
- **Change 1137 (blank paragraph).** In `AtsushiSakai/PythonRobotics`, a paragraph of full-width spaces should render as an empty `<p></p>`. The change keeps the spaces.

### Both runs together

The question here is whether two changes are the same bug. I counted them as the same when they produce exactly the same wrong output on every real document and setting. Changes that differ only on generated documents were compared by their wrong output on the first differing generated document.

- 68 changes passed every official test: 29 from DeepSeek and 39 from GLM.
- Counting a bug once when both models made it, that is **66**. Two bugs were made by both models: a line-ending rewrite that breaks lone carriage-return line endings, and merging text pieces in the XML output. Under a looser rule (same affected documents), one more is shared: wrong source positions on text in the XML output. That makes 65.
- Each model also repeated some of its own bugs. Merging every repeat, the 68 changes are **48 different bugs**: 13 change ordinary HTML, 29 change only XML or source positions, and 6 change nothing on real documents. None of the bugs both models made change ordinary HTML.

## 4. Speed comparison, checked again

The worry was that "the original commonmark.js is 2× faster than markdown-it" goes against markdown-it's reputation. I downloaded markdown-it's repository at the released tag 15.0.3 into its own new folder and treated it as untrusted. I used its `benchmark/samples` (27 files) and its way of calling each parser:

- one instance, created once;
- markdown-it with the `commonmark` preset;
- its benchmark's "simple URLs" variant;
- the full preset with html, linkify and typographer;
- `marked(text)`.

Each sample is rendered over and over, as in its `benchmark.mjs`. This ran on the timing cores 6–7, which are idle while GLM is paused. Script: `bench/pushmain/analysis-mdit.mjs`. Data: `followUpAnalysis.speedDoubleCheck`.

Speed relative to the original commonmark.js (higher is faster):

| Parser | markdown-it's own samples | Real-world holdout, each parser alone |
|---|---:|---:|
| commonmark.js, original | 1.00× | 1.00× |
| commonmark.js, DeepSeek final | 1.92–1.98× | 2.04–2.07× |
| markdown-it 15.0.3 (npm), commonmark preset | 0.47–0.48× | 0.44–0.48× |
| markdown-it 15.0.3 (npm), simple URLs | 0.48–0.49× | 0.50–0.60× |
| markdown-it 15.0.3 (npm), full preset | 0.39–0.40× | 0.31–0.33× |
| marked 18.3.0 | 0.56–0.58× | 0.44× |
| markdown-it 14.3.3 (npm), commonmark preset | 0.84× | 0.68× |
| **markdown-it 15.0.3 from its own source files** (what its benchmark runs) | **0.95×** | **1.08×** |

Ranges are two runs: plain Node, and Node with our earlier flags.

What this shows:

- **Our harness was fair.** It creates one markdown-it instance, not one per document. Plugins, linkify and typographer are off, and there are three warm-up passes. Our Node flags made no difference (0.48× with them, 0.47× without). markdown-it's default link handling costs only a few percent.
- **The markdown-it package people install is the slow part.** The same 15.0.3 code is about twice as fast when run from its source files (0.95×) as from the npm package (0.47×). Older releases 12.3 to 14.3 run at 0.80–0.84× on the samples, and 15.0.0 dropped to 0.42×. The 15.x package is built with a tool that sets every object field through a slow helper function. In a throwaway copy of the package, replacing that helper with plain assignment brought it to 0.84×.
- markdown-it's own benchmark runs its source files, not the published package. That is why its reputation does not match what users get from npm 15.x.

**Which numbers to trust:**

- For "how fast is what people install today", trust our earlier numbers. They are confirmed here: markdown-it 15.0.3 from npm runs at about 0.45–0.5× the original commonmark.js.
- For "how fast is markdown-it's code", the fair figure is about 0.95–1.08× the original, so roughly even with commonmark.js.
- Either way, the DeepSeek final is about 2× the original. That makes it about 2× markdown-it's code and about 4× the markdown-it package.

All of this is on this machine with Node 26.13.1.
