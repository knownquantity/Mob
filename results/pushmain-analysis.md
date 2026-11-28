# Push-to-main (DeepSeek run): follow-up analyses

Both analyses ran after the DeepSeek run ended. They used the non-timing cores 0–4 only and made no model calls. The GLM-5.3 run was running at the same time and was not changed. Scripts: `bench/pushmain/analysis-tests.mjs` and `bench/pushmain/analysis-speed.mjs`. Data: `results/pushmain.json` under `followUpAnalysis`.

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

In this setup the original commonmark.js was already about twice as fast as markdown-it and marked. The swarm's version is about 4 times as fast as either on real documents. These figures are for this machine, Node 26, and these documents and settings. Published benchmarks on other inputs may differ.
