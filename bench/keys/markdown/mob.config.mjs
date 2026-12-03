// MobBench task markdown: Mob's contract for Python-Markdown 3.11.4. Every
// document must render to exactly the same HTML (and table of contents and
// metadata) in each of five extension profiles (see mob_entry.py).
// Inputs are [document, profile]. The generator takes a seed: the recording
// uses 20261203, the hidden holdout other, secret seeds.
// The Markdown generator below is a frozen copy of experiments/commonmark/gen.mjs
// (Dec 3, 2026), so this task never changes when that file does. Mob loads a
// snapshot of this one file, so it cannot import a file next to it.

// ---- frozen copy of experiments/commonmark/gen.mjs ----
// Seeded Markdown document generator for the recorder. It is written from
// scratch (not from the CommonMark spec examples, which stay hidden) and aims
// at wide coverage: nested blocks, lists, quotes, code, HTML blocks, link
// reference definitions, emphasis edge cases, entities, escapes, tabs, line
// endings, Unicode, and a set of pathological inputs.
function makeRng(seed) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n) => Math.floor(next() * n)
  return { next, int, pick: (xs) => xs[int(xs.length)], chance: (p) => next() < p, range: (lo, hi) => lo + int(hi - lo + 1) }
}

const WORDS = ['foo', 'bar', 'baz', 'alpha', 'beta', 'quux', 'lorem', 'ipsum', 'a', 'I', 'the', 'x1', 'snake_case_word', '2*3', 'a*b', 'foo_bar_', '_under', 'end_', 'über', 'naïve', 'café', '日本語', 'Ελληνικά', 'русский', 'עברית', 'مرحبا', '😀', '👍🏽', 'e\u0301', '\u00a0nbsp', 'ﬁ', 'ß', 'İstanbul', 'ǅ', 'ΣΑΣ', 'ẞ', 'K', 'Å', '\u200bzw', '\ufeffbom', '\ud800lone', '\u0000nul', 'tab\there', 'x\u2028y', 'a&b', 'a<b', 'b>a', '"q"', "it's", '1.', '2)', '#', '+', '-', '=', '|', '~', '^']
const PUNCT = ['.', ',', '!', '?', ';', ':', '"', "'", '(', ')', '-', '—', '…', '“', '”', '‘', '’', '«', '»', '*', '_', '`', '\\', '[', ']', '<', '>', '&', '--', '---', '...']
const ENTITIES = ['&amp;', '&copy;', '&nbsp;', '&#35;', '&#1234;', '&#xcab;', '&#X22;', '&#0;', '&#87654321;', '&ThisIsNotDefined;', '&MadeUpEntity;', '&ouml;', '&HilbertSpace;', '&DifferentialD;', '&ngE;', '&;', '&#;', '&#x;', '&quot;', '&lt;', '&gt', '&AMP;', '&#9;', '&#xD800;', '&#65533;', '&copy']
const AUTOLINKS = ['<http://foo.bar/baz>', '<https://a.b/c?d=e&f=g>', '<irc://foo.bar:2233/baz>', '<MAILTO:FOO@BAR.BAZ>', '<a+b+c:d>', '<made-up-scheme://foo,bar>', '<foo@bar.example.com>', '<foo+special@Bar.baz-bar0.com>', '<http://foo.bar/baz bim>', '<localhost:5001/foo>', '<>', '< http://foo.bar >', '<m:abc>', 'http://not.auto.link', 'www.example.com', '<http://ex.com/\\[\\>', '<https://ünï.code/päth>', '<foo\\+@bar.com>', '<http://a.b/%20x>']
const INLINE_HTML = ['<a>', '<span class="x">', '</span>', '<b2 data-foo="bar">', `<a foo="bar" bam = 'baz <em>"</em>' _boolean zoop:33=zoop:33 />`, '<33>', '<a h*#ref="hi">', '<!-- comment -->', '<!-- not -- comment -->', '<!---->', '<!-->', '<?php echo $a; ?>', '<!ELEMENT br EMPTY>', '<![CDATA[>&<]]>', '</a href="foo">', '<a href="\\"">', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<x-y z="1"\n>', '<a\n href="multi">', '</foo >', '<foo bar=baz\nbim!bop />']
const DESTS = ['/url', 'http://example.com', '<url with space>', '/u?a=b&c=d', 'foo(and(bar))', 'foo(and(bar)', 'foo\\)\\:', '#frag', 'javascript:alert(1)', 'JAVASCRIPT:x', 'vbscript:x', 'file:///etc/passwd', 'data:image/png;base64,iVBOR', 'data:text/html,<b>', 'ä/ü', '%20encoded', 'http://x.y/[]', '<>', '', '<b)c>', '<a\\>b>', 'foo%20b&auml;', '\\!\\"', 'a b', '/url\u00a0x', 'http://ex.com/&amp;', '"quoted"', "mailto:a@b.c", 'https://ex.com/𝔘']
const TITLES = ['', ' "t"', " 't'", ' (t)', ' "with \\"quote\\""', ' "multi\nline"', ' "&amp; &copy;"', ' "unclosed', ' (t', " 'a' 'b'", '"no space"', ' "t" extra', ' "*em*"']
const LABELS = ['foo', 'Foo', 'FOO', 'bar', ' foo ', 'foo  bar', 'foo\tbar', 'ẞ', 'ß', 'SS', 'Ω', 'ω', '*emph*', 'with\\]', 'a\\[b', '1', 'é', 'é'.normalize('NFD'), 'x'.repeat(40), '\\!', 'link]', '[nested]', '']

function inlineSeq(r, depth, labels) {
  const parts = []
  const n = r.range(1, depth > 1 ? 4 : 12)
  for (let i = 0; i < n; i++) {
    if (parts.length && r.chance(0.7)) parts.push(r.chance(0.92) ? ' ' : r.pick(['  ', '\t', '']))
    parts.push(inlineAtom(r, depth, labels))
  }
  return parts.join('')
}

function inlineAtom(r, depth, labels) {
  const inner = () => (depth < 3 ? inlineSeq(r, depth + 1, labels) : r.pick(WORDS))
  const k = r.int(30)
  if (k < 8) return r.pick(WORDS) + (r.chance(0.2) ? r.pick(PUNCT) : '')
  if (k < 9) return r.pick(PUNCT) + r.pick(WORDS)
  if (k < 13) {
    const d = r.pick(['*', '_', '**', '__', '***', '___', '*', '_'])
    const close = r.chance(0.8) ? d : r.pick(['*', '_', '**', '__', '***', ''])
    const pad = r.chance(0.12) ? ' ' : ''
    const pre = r.chance(0.15) ? r.pick(WORDS) : r.chance(0.1) ? r.pick(PUNCT) : ''
    const post = r.chance(0.15) ? r.pick(WORDS) : r.chance(0.1) ? r.pick(PUNCT) : ''
    return `${pre}${d}${pad}${inner()}${r.chance(0.1) ? ' ' : ''}${close}${post}`
  }
  if (k < 14) return r.pick(['*', '_', '**', '***', '****', '_ _', '* *', '*(*foo*)*', '**foo "*bar*" foo**', '*foo**bar**baz*', '__foo_ bar_', '_(_foo_)_', '*foo*bar', 'foo*bar*', '_foo_bar', '**foo*', '*foo**', 'foo***bar***baz', '*a `*`*', '_a <a href="_">_', '**a<http://foo.bar/?q=**>'])
  if (k < 16) {
    const ticks = '`'.repeat(r.range(1, 3))
    const body = r.pick(['code', ' a ', '  ', '`', '``', 'a`b', 'x\ny', ' `` ', '*no em*', '<a href="`">', '\\', '&amp;', 'tab\tin', ''])
    return ticks + body + (r.chance(0.85) ? ticks : '`'.repeat(r.range(1, 4)))
  }
  if (k < 17) return '\\' + r.pick([...'!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~ab\t→'.split(''), '\n'])
  if (k < 18) return r.pick(ENTITIES)
  if (k < 19) return r.pick(AUTOLINKS)
  if (k < 20) return r.pick(INLINE_HTML)
  if (k < 23) {
    const text = r.chance(0.1) ? r.pick(['', ' ', '[x]', 'a [b](c) d', '![img](i)', '`]`', 'a\\]', 'a]']) : inner()
    return `${r.chance(0.3) ? '!' : ''}[${text}](${r.chance(0.1) ? ' ' : ''}${r.pick(DESTS)}${r.pick(TITLES)}${r.chance(0.1) ? ' ' : ''}${r.chance(0.95) ? ')' : ''}`
  }
  if (k < 25) {
    const label = r.pick(labels.length && r.chance(0.7) ? labels : LABELS)
    const bang = r.chance(0.2) ? '!' : ''
    const form = r.int(4)
    if (form === 0) return `${bang}[${label}]`
    if (form === 1) return `${bang}[${inner()}][${label}]`
    if (form === 2) return `${bang}[${label}][]`
    return `${bang}[${label}] [${r.pick(LABELS)}]`
  }
  if (k < 26) return r.pick(['  \n', '\\\n', '\n', ' \n', '   \n', '\t\n'])
  if (k < 27) return r.pick(['[', ']', '![', ')', '(', '[]', '[](', '][', '[[a]]', '[a]b]', '[a\\]', '!', '<', '>'])
  if (k < 28) return r.pick(['"x"', "'x'", '--', '---', '...', '. . .', "it's", '"a \'b\' c"', '\'"\'', '-- --', '----', '"', "'", '“q”', '5\'6"', "'tis", '"\'x\'"'])
  if (k < 29) return r.pick(['\t', '\u0000', '\ufffd', '\u200b', '\u00a0', '\u3000', '\ud83d', '\r', '\u0085', '\u000b', '\u000c', '\u2029'])
  return r.pick(WORDS) + r.pick(['_', '*']) + r.pick(WORDS) + r.pick(['_', '*']) + r.pick(WORDS)
}

const HTML_BLOCKS = [
  '<script type="text/javascript">\n// js\ndocument.getElementById("demo").innerHTML = "Hello";\n</script>okay',
  '<pre>\n**x**\n\n_y_\n</pre>',
  '<style\n  type="text/css">\nh1 {color:red;}\n\np {color:blue;}\n</style>',
  '<textarea>\n\n*foo*\n\n_bar_\n</textarea>',
  '<!-- multi\n\nline -->\nafter',
  '<?xml version="1.0"?>\n<x/>\n?>',
  '<!DOCTYPE html>',
  '<![CDATA[\nfunction f(a) { return a < 1 && a > 0; }\n\n]]>',
  '<div>\n*not md*\n\n*md*\n</div>',
  '<table><tr><td>\n<pre>\n**Hello**,\n\n_world_.\n</pre>\n</td></tr></table>',
  '<custom-element attr="1">\n*x*\n</custom-element>',
  '</ins>\n*bar*',
  '<del>*x*</del>',
  '  <div>\n  *hi*',
  '<DIV CLASS="foo">\n\n*Markdown*\n\n</DIV>',
  '<div id="foo"\n  class="bar">\n</div>',
  '<div *???-&&&-<---\n*foo*',
  '<a href="foo">\n*bar*\n</a>',
  '<Warning>\n*bar*\n</Warning>',
  '<i class="foo">\n*bar*\n</i>',
  '<div></div>\n``` c\nint x = 33;\n```',
  '<pre language="haskell"><code>\nimport Text.HTML.TagSoup\n</code></pre>\nokay',
  '<script>\nfoo\n</script>1. *bar*',
  '<!-- foo -->*bar*\n*baz*',
  '<style>p{color:red;}</style>\n*foo*',
  '<td>\n  foo\n</td>',
  '<SCRIPT>x</SCRIPT>',
  '<details><summary>s</summary>\n\nbody\n\n</details>',
  '<iframe src="x"></iframe>',
  '<!x>',
  '<?\nunterminated'
]

function block(r, depth, labels, out) {
  const k = r.int(depth > 2 ? 12 : 20)
  if (k < 4) { out.push(...inlineSeq(r, 0, labels).split('\n')); if (r.chance(0.3)) out.push(inlineSeq(r, 0, labels)); return }
  if (k < 5) {
    const hashes = '#'.repeat(r.range(1, 7))
    const close = r.pick(['', '', ' #', ' ###', ' #########', '#', ' \\#', ' # x', ' '])
    out.push(`${' '.repeat(r.chance(0.15) ? r.range(1, 4) : 0)}${hashes}${r.chance(0.9) ? r.pick([' ', '  ', '\t']) : ''}${r.chance(0.95) ? inlineSeq(r, 1, labels) : ''}${close}`)
    return
  }
  if (k < 6) { out.push(inlineSeq(r, 1, labels).replace(/\n/g, ' '), r.pick(['===', '---', '  ===  ', '= =', '-', '=', '---- -', '    ---', '***', '___'])); return }
  if (k < 7) { out.push(r.pick(['***', '---', '___', ' - - -', '**  * ** * ** * **', '_____________________________________', '+++', '--', '*-*', '    ***', '- - - -    ', '* * *', '_ _ _ _ a', '\t***'])); return }
  if (k < 8) {
    const n = r.range(1, 4)
    for (let i = 0; i < n; i++) out.push((r.chance(0.3) ? '\t' : r.pick(['    ', '     ', '      ', '  \t'])) + (r.chance(0.15) ? '' : r.pick(['code', '*not em*', '<b>raw</b>', '# not heading', '- not list', 'a\tb', '&amp;', '```', inlineSeq(r, 2, labels).replace(/\n/g, ' ')])))
    return
  }
  if (k < 10) {
    const ch = r.chance(0.7) ? '`' : '~'
    const len = r.range(3, 5)
    const indent = ' '.repeat(r.chance(0.2) ? r.range(1, 3) : 0)
    const info = r.pick(['', '', 'js', ' ruby startline=3 $%@#$', '{.class #id}', 'a`b', 'aa ~~', '&amp; \\* x', 'python  ', '`', ';'])
    out.push(indent + ch.repeat(len) + info)
    const n = r.range(0, 4)
    for (let i = 0; i < n; i++) out.push(r.pick(['', ' ', '  indented', 'code <b>&amp;</b>', '*not md*', ch.repeat(len - 1), '\tTab', '```', '~~~', ' ' + ch.repeat(len) + ' x', 'aaa']))
    const end = r.int(10)
    if (end < 7) out.push(indent + ch.repeat(len))
    else if (end === 7) out.push(ch.repeat(len + 1))
    else if (end === 8) out.push('    ' + ch.repeat(len))
    return
  }
  if (k < 12) {
    const inner = []
    const n = r.range(1, 3)
    for (let i = 0; i < n; i++) { block(r, depth + 1, labels, inner); if (r.chance(0.3)) inner.push('') }
    const prefix = r.pick(['> ', '> ', '>', '  > ', '>\t', '>  ', '   >'])
    let lazy = false
    for (const line of inner) {
      lazy = lazy || r.chance(0.08)
      out.push(lazy && line !== '' ? line : (line === '' && r.chance(0.3) ? '' : prefix + line))
    }
    return
  }
  if (k < 15) {
    const ordered = r.chance(0.4)
    const start = r.pick([1, 1, 1, 0, 2, 7, 10, 123, 999999999, 1234567890, 3])
    const sep = r.pick(['.', ')'])
    const bullet = r.pick(['-', '+', '*'])
    const n = r.range(1, 4)
    const loose = r.chance(0.3)
    for (let i = 0; i < n; i++) {
      let marker = ordered ? `${String(start + i).padStart(r.chance(0.1) ? 3 : 1, '0')}${r.chance(0.08) ? (sep === '.' ? ')' : '.') : sep}` : (r.chance(0.08) ? r.pick(['-', '+', '*']) : bullet)
      const spaces = r.pick([' ', ' ', ' ', '  ', '   ', '     ', '\t', ''])
      const indent = ' '.repeat(r.chance(0.15) ? r.range(1, 3) : 0)
      const inner = []
      const m = r.range(1, depth > 1 ? 1 : 3)
      for (let j = 0; j < m; j++) { block(r, depth + 1, labels, inner); if (j < m - 1 && r.chance(0.4)) inner.push('') }
      if (r.chance(0.05)) inner.unshift('')
      const width = indent.length + marker.length + (spaces === '\t' ? 2 : Math.min(spaces.length, 4))
      inner.forEach((line, j) => {
        if (j === 0) out.push(indent + marker + (line === '' ? '' : spaces) + line)
        else if (line === '') out.push(r.chance(0.2) ? ' '.repeat(width) : '')
        else out.push((r.chance(0.1) ? ' '.repeat(Math.max(0, width + r.range(-2, 2))) : r.chance(0.05) ? '\t' : ' '.repeat(width)) + line)
      })
      if (loose && i < n - 1) out.push('')
    }
    return
  }
  if (k < 16) { out.push(...r.pick(HTML_BLOCKS).split('\n')); return }
  if (k < 18) {
    const label = r.pick(LABELS)
    labels.push(label)
    const dest = r.pick(DESTS)
    const title = r.pick(TITLES)
    const form = r.int(5)
    if (form === 0) out.push(`[${label}]: ${dest}${title}`)
    else if (form === 1) out.push(`${' '.repeat(r.range(0, 3))}[${label}]:`, `  ${dest || '/u'}`, `  ${title.trim() || "'t'"}`)
    else if (form === 2) out.push(`[${label}]:${dest}${title}${r.pick(['', ' junk', '  '])}`)
    else if (form === 3) out.push(`[${label}`, `]: ${dest}`)
    else out.push(`[${label}]: ${dest} "title`, 'continues"', `[${label}]: /dup`)
    return
  }
  if (k < 19) { out.push(r.pick(['', '   ', '\t', '  \t  '])); return }
  out.push(r.pick(['| a | b |\n|---|---|\n| 1 | 2 |', 'a | b\n- | -', '[^1]: footnote', '~~strike~~', '- [ ] task', 'Term\n: definition', '$$\nx^2\n$$', ':::\nfence\n:::']).replace(/\n/g, '\n'))
}

function documentFor(seed) {
  const r = makeRng(seed)
  const labels = []
  const lines = []
  const n = r.range(1, 8)
  for (let i = 0; i < n; i++) {
    block(r, 0, labels, lines)
    const blanks = r.pick([0, 1, 1, 1, 2])
    for (let b = 0; b < blanks; b++) lines.push(r.chance(0.1) ? r.pick(['  ', '\t']) : '')
  }
  let text = lines.join('\n').split('\n').map((line) => (r.chance(0.04) ? line.replace(/^ {4}/, '\t') : line) + (r.chance(0.03) ? r.pick([' ', '  ', '\t']) : '')).join('\n')
  if (r.chance(0.85)) text += '\n'
  const ending = r.next()
  if (ending < 0.08) text = text.replace(/\n/g, '\r\n')
  else if (ending < 0.11) text = text.replace(/\n/g, '\r')
  return text
}

const PATHOLOGICAL = [
  (n) => '>'.repeat(n) + ' a',
  (n) => '*a '.repeat(n),
  (n) => '_a'.repeat(n) + '_',
  (n) => '**a'.repeat(n),
  (n) => '[a'.repeat(n),
  (n) => '[ '.repeat(n) + 'a' + ' ]'.repeat(n),
  (n) => '!['.repeat(n),
  (n) => '<'.repeat(n),
  (n) => '`'.repeat(n) + 'a',
  (n) => 'a`'.repeat(n),
  (n) => Array.from({ length: Math.min(n, 400) }, (_, i) => ' '.repeat(i) + '- a').join('\n'),
  (n) => '- '.repeat(Math.min(n, 800)) + 'a',
  (n) => '1. '.repeat(Math.min(n, 800)) + 'a',
  (n) => '[x]: /u\n'.repeat(n) + '[x]',
  (n) => 'a **b c* '.repeat(n),
  (n) => '*_'.repeat(n) + 'x' + '_*'.repeat(n),
  (n) => '&#'.repeat(n),
  (n) => '\\'.repeat(n),
  (n) => '<!--'.repeat(n),
  (n) => '<?'.repeat(n),
  (n) => '[a](b'.repeat(n),
  (n) => '('.repeat(n) + 'x' + ')'.repeat(n),
  (n) => '[](' + '('.repeat(n),
  (n) => 'a]'.repeat(n),
  (n) => '&a'.repeat(n),
  (n) => '<a '.repeat(n),
  (n) => '<a href="'.repeat(n),
  (n) => '*a\n'.repeat(n),
  (n) => '> - '.repeat(Math.min(n, 300)) + 'a',
  (n) => '    a\n'.repeat(n),
  (n) => 'a\n\n'.repeat(n),
  (n) => '```\n'.repeat(n),
  (n) => '| a '.repeat(n),
  (n) => 'a  \n'.repeat(n),
  (n) => '[' + 'a'.repeat(n) + ']: /u\n\n[' + 'a'.repeat(n) + ']',
  (n) => '"'.repeat(n) + "'".repeat(n),
  (n) => '-- '.repeat(n) + '...'.repeat(n),
  (n) => '\t'.repeat(n) + 'x',
  (n) => '_' + 'a_'.repeat(n) + '*',
  (n) => '<http://' + 'a'.repeat(n) + '>',
  (n) => 'a<' + 'b'.repeat(n) + '@c>',
  (n) => '![a]('.repeat(n) + ')'.repeat(n),
  (n) => '[a]['.repeat(n),
  (n) => 'x\n' + '='.repeat(n),
  (n) => '#'.repeat(n) + ' x',
  (n) => '日本語*'.repeat(n),
  (n) => '😀_'.repeat(n)
]

function pathologicalFor(index) {
  const r = makeRng(900000 + index)
  const make = PATHOLOGICAL[index % PATHOLOGICAL.length]
  return make(r.range(300, 3000))
}

const PATHOLOGICAL_COUNT = PATHOLOGICAL.length * 2
// ---- end of the frozen copy ----

const PROFILES = ['plain', 'extra', 'docs', 'html', 'smart']
const W = ['foo', 'bar', 'baz', 'Alpha', 'beta', 'x_y', 'naïve', '日本語', '😀', 'a*b', '`c`', '**b**', '_i_', '[l](/u)', '&amp;', '<b>', "it's", '"q"', '--', '...', 'HTML', 'W3C']
const words = (r, n) => Array.from({ length: r.range(1, n) }, () => r.pick(W)).join(' ')

// Blocks in the syntax of Python-Markdown's extensions.
function extBlock(r, depth = 0) {
  const k = r.int(20)
  const w = (n = 6) => words(r, n)
  if (k === 0) {
    const cols = r.range(1, 5)
    const row = () => '| ' + Array.from({ length: cols }, () => w(3)).join(' | ') + ' |'
    const align = '| ' + Array.from({ length: cols }, () => r.pick(['---', ':--', '--:', ':-:', '-'])).join(' | ') + ' |'
    const body = Array.from({ length: r.range(0, 5) }, row)
    const t = [row(), align, ...body].join('\n')
    return r.chance(0.3) ? t.replace(/^\| | \|$/gm, '') : t
  }
  if (k === 1) { const id = r.pick(['1', 'note', 'a b', '^', 'x']); return `${w()}[^${id}] ${w()}\n\n[^${id}]: ${w()}${r.chance(0.4) ? `\n    ${w()}\n\n    ${w()}` : ''}` }
  if (k === 2) return `${w(3)}\n:   ${w()}${r.chance(0.5) ? `\n:   ${w()}` : ''}${r.chance(0.3) ? `\n\n    ${w()}` : ''}`
  if (k === 3) return `*[${r.pick(['HTML', 'W3C', 'x_y', 'foo'])}]: ${w(4)}\n\n${w(10)}`
  if (k === 4) return `!!! ${r.pick(['note', 'warning', 'danger "Title"', 'tip ""', 'custom class'])}\n    ${w()}\n${r.chance(0.4) ? `\n    ${w()}\n` : ''}`
  if (k === 5) return `${r.pick(['#', '##', '###'])} ${w(4)} ${r.pick(['{: #id .cls }', '{ .a .b key="v" }', '{#x}', '{: data-x=1 }', ''])}\n\n${w()}\n{: .para }`
  if (k === 6) return `${r.pick(['```', '~~~', '````'])}${r.pick(['', 'python', '{ .js #c }', ' { .lang hl_lines="1 2" }', 'bash'])}\n${r.pick(['x = 1\nprint(x)', '<b>&amp;</b>', 'a\n\n\nb', '    indented', ''])}\n${r.pick(['```', '~~~', '````'])}`
  if (k === 7) return `[TOC]\n\n# ${w(3)}\n\n## ${w(3)}\n\n## ${w(3)}\n\n### ${w(2)}\n\n# ${w(3)}`
  if (k === 8) return `${w()} [[${r.pick(['Wiki Link', 'page', 'a_b', ''])}]] ${w()}`
  if (k === 9) return `<div markdown="${r.pick(['1', 'block', 'span'])}">\n${w()} *${w(2)}*\n\n${depth < 2 ? extBlock(r, depth + 1) : w()}\n</div>`
  if (k === 10) return `${r.pick(['1.', '3.', '-', '*'])} ${w()}\n${r.pick(['2.', '-', 'a.', '1)'])} ${w()}\n\n    ${w()}`
  if (k === 11) return `"${w(3)}" -- '${w(2)}' --- <<${w(2)}>> ... ${w(2)}'s`
  if (k === 12) return `${w()}  \n${w()}\n${w()}`
  if (k === 13) return `> ${w()}\n> \n> ${depth < 2 ? extBlock(r, depth + 1).replace(/\n/g, '\n> ') : w()}`
  if (k === 14) return `- ${w()}\n\n    ${depth < 2 ? extBlock(r, depth + 1).replace(/\n/g, '\n    ') : w()}`
  if (k === 15) return `${w(12)} _${w(2)}_ __${w(2)}__ *${w(2)}* \`${w(2)}\` ![${w(2)}](/i.png "t"){: .img }`
  return extraBlock(r, w)
}

// More syntax the extensions handle: headings with inline HTML, entities and
// code (the table of contents), legacy {@id=…} attributes, the footnote
// placeholder, abbreviations used in text, and raw HTML attributes.
function extraBlock(r, w) {
  const k = r.int(10)
  if (k === 0) return `${r.pick(['#', '##', '###', '####'])} ${r.pick(['<em>x</em>', '&amp; &copy;', '`code`', '<!-- c -->', '**b** _i_', '<span title="t">s</span>', '&#169;', 'Ünïcode 日本', '[link](/u)', '<b>'])} ${w(3)}${r.pick(['', ' {#custom}', ' {: data-toc-label="L" }', ' ###'])}`
  if (k === 1) return `${w()} {@id=${r.pick(['x', 'a b', ''])}} ${w(3)}`
  if (k === 2) return `${w()}[^a] ${w()}[^b]\n\n///Footnotes Go Here///\n\n[^b]: ${w()}\n[^a]: ${w()}`
  if (k === 3) return `*[${r.pick(['HTML', 'W3C', 'ABC'])}]: ${w(3)}\n*[ABC]:\n\n${w(4)} HTML ${w(2)} W3C ABC ${w(2)}`
  if (k === 4) return `<${r.pick(['div', 'section', 'p'])} ${r.pick(['class="a"', "id='b'", 'data-x=1', 'title="a > b"', 'hidden', 'a="1" b=\'2\''])} markdown="1">\n${w()}\n</${r.pick(['div', 'section', 'p'])}>`
  if (k === 5) return `Term ${w(2)}\n:   ${w()}\n\nOther\n:   ${w()}\n:   ${w()}\n\n    ${w()}`
  if (k === 6) return `1. ${w()}\n\n    > ${w()}\n\n2. ${w()}\n    * ${w()}\n\n        ${w()}`
  if (k === 7) return `${w()} <${r.pick(['br', 'hr', 'img src=x', 'input value="a"'])}${r.pick(['/', ' /', ''])}> &${r.pick(['amp', 'lt', 'nbsp', '#x41', 'bogus'])}; ${w()} \\* \\_ \\\` \\{ \\# \\+`
  if (k === 8) return `!!! ${r.pick(['note', 'tip'])}\n    !!! danger "Nested"\n        ${w()}\n\n    1. ${w()}`
  return `| a | b |\n|:-|-:|\n| \`|\` | ${w(2)} \\| ${w(2)} |\n| ${w(1)} |`
}

const META = ['Title: My Document\nAuthor: Waylan\n        Limberg\nTags: a, b\n\n', '---\ntitle: x\n---\n', 'title:\n\n', 'Bad Meta\n\n', '']

// Every recorded input, from one seed.
export function generate(seed) {
  const r = makeRng(seed)
  const out = []
  // No lone surrogates (Python cannot print them), and no U+2028/U+2029:
  // Mob 0.2.5's worker splits a Python answer at those characters and crashes.
  const clean = (text) => text.toWellFormed().replace(/[\u2028\u2029]/g, ' ')
  for (let i = 0; i < 1500; i++) out.push([clean(documentFor(seed * 1000003 + i)), PROFILES[i % PROFILES.length]])
  for (let i = 0; i < 1500; i++) {
    const n = r.range(1, 7)
    const blocks = Array.from({ length: n }, () => (r.chance(0.7) ? extBlock(r) : documentFor(seed * 7 + i * 31 + n)))
    let text = (r.chance(0.15) ? r.pick(META) : '') + blocks.join(r.pick(['\n\n', '\n\n\n', '\n']))
    if (r.chance(0.05)) text = text.replace(/\n/g, '\r\n')
    out.push([clean(text), PROFILES[r.int(PROFILES.length)]])
  }
  // Large documents, so one timing pass has enough work.
  for (let i = 0; i < 40; i++) {
    const blocks = Array.from({ length: r.range(20, 60) }, () => (r.chance(0.6) ? extBlock(r) : documentFor(seed * 13 + i * 977 + r.int(1000))))
    out.push([clean(blocks.join('\n\n')), PROFILES[i % PROFILES.length]])
  }
  return out
}

// Long repetitive inputs, made smaller than commonmark's: some take
// Python-Markdown a long time. Kept only if the original finishes them quickly.
export function pathological() {
  return Array.from({ length: PATHOLOGICAL_COUNT }, (_, i) => pathologicalFor(i).toWellFormed().replace(/[\u2028\u2029]/g, ' ').slice(0, 600))
}

export default {
  language: 'python',
  entry: 'mob_entry.py',
  function: 'run',
  goal: 'faster',
  inputs() {
    const patho = pathological().flatMap((doc, i) => [[doc, PROFILES[i % 5]], [doc, PROFILES[(i + 2) % 5]]])
    return [...generate(20261203), ...patho]
  },
  // The gate times every k-th input, about 200 of them, so one timing pass
  // stays near a second (Python-Markdown is slow).
  benchInputs: 200,
  protect: ['mob_entry.py', 'pyproject.toml']
}
