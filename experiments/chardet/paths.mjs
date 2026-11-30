// Shared paths and pins for the chardet-to-Rust experiment. The work
// directory holds the downloads (untrusted data, sha256-checked), the pinned
// Python and the vendored Rust crates, the private target repo whose main the
// swarm lands on, and, separately, the hidden tests and the holdout, which no
// gate job can read: the sandbox shows a job only the folders it names.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '../..')
export const EXPERIMENT = HERE
export const WORK = process.env.PUSHMAIN_DIR ?? path.join(ROOT, 'experiments/.work/chardet')
export const DOWNLOAD = path.join(WORK, 'download')
export const ORIGINAL = path.join(WORK, 'original') // chardet 7.7.0, pure Python, as published
export const TARGET = path.join(WORK, 'target') // the repo the swarm pushes to
export const HIDDEN = path.join(WORK, 'hidden') // chardet's own test files
export const HOLDOUT = path.join(WORK, 'holdout') // Wikipedia + CPython CJK texts
export const VENDOR = path.join(WORK, 'vendor') // the only crates a build may use
export const DATA = path.join(WORK, 'data') // judge results

export const VERSION = '7.7.0'
export const PINS = {
  // The pure-Python wheel: the same code as the compiled wheels, without mypyc.
  wheel: {
    url: 'https://files.pythonhosted.org/packages/py3/c/chardet/chardet-7.7.0-py3-none-any.whl',
    sha256: '11cf9b719ea3675a2a7d8a3071bbe4d7ea24b26bfe39a51588d515ddd05cacad'
  },
  // The compiled wheel (mypyc + Cython) for CPython 3.13 on x86-64 Linux: the
  // speed the port has to beat. Used only by timing.mjs.
  compiledWheel: {
    url: 'https://files.pythonhosted.org/packages/ca/04/0b5fd38375ae182cec6446dd3121aaff5ae18fd12b98b10161a58b720db9/chardet-7.7.0-cp313-cp313-manylinux2014_x86_64.manylinux_2_17_x86_64.manylinux_2_28_x86_64.whl',
    sha256: 'c519c10c315a675bcfd4b55c0e0de1859ca5a39881d8f69750500102c2fc5d2f'
  },
  // chardet/test-data at the commit tagged 7.7.0: 3,138 labelled files.
  testData: {
    url: 'https://codeload.github.com/chardet/test-data/tar.gz/b0c0d206913ba118ffea2f7d306883e7a4a76db7',
    sha256: 'da5b7cd7b262d1541821dab8e131e9f40b9214fe343a15bd04256b42edfcb9d4'
  },
  // UDHR in XML (eric-muller/udhr), for the practice inputs.
  udhr: {
    url: 'https://codeload.github.com/eric-muller/udhr/tar.gz/e6a1b6f8cb048fba115d6b81bab47875a4eca0d8',
    sha256: '686190233ba54656db9909eb8d462c06c3e6f1eb93f5223e2e8eab3569b8c44a'
  },
  // CPython's CJK codec test texts (Lib/test/cjkencodings), for the holdout.
  // sha256 over "<name>\0<sha256 of file>\n" for the 30 files in name order.
  cjk: {
    base: 'https://raw.githubusercontent.com/python/cpython/v3.13.15/Lib/test/cjkencodings/',
    files: ['big5', 'big5hkscs', 'cp949', 'euc_jisx0213', 'euc_jp', 'euc_kr', 'gb18030', 'gb2312', 'gbk', 'hz', 'iso2022_jp', 'iso2022_kr', 'johab', 'shift_jis', 'shift_jisx0213'].flatMap((n) => [`${n}-utf8.txt`, `${n}.txt`]),
    sha256: 'c8ccfcf7d734426abaae2cc433fc0b0e5335e6488fb72403c64920339a081d00'
  },
  python: '3.13.15', // installed with uv; codecs and Unicode tables come from it
  rust: '1.100.1' // installed with rustup
}
