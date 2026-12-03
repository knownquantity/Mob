// MobBench task html5lib: Mob's contract for html5lib 1.1 (with six 1.17.0 and
// webencodings 0.6.1). Every document must parse to exactly the same tree,
// with the same parse errors, and serialize to exactly the same HTML, in each
// mode of mob_entry.py. Inputs are [op, html, options]. The generator takes a
// seed: the recording uses 20261203, the hidden holdout other, secret seeds.

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
let r = rng(20261203)
const pick = (a) => a[Math.floor(r() * a.length)]
const int = (n) => Math.floor(r() * n)
const chance = (p) => r() < p

const TAGS = ['p', 'div', 'span', 'a', 'b', 'i', 'em', 'strong', 'u', 'font', 'nobr', 'table', 'tr', 'td', 'th', 'tbody', 'thead', 'caption', 'col', 'colgroup',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'pre', 'listing', 'textarea', 'select', 'option', 'optgroup', 'form', 'input', 'button', 'img', 'br',
  'hr', 'script', 'style', 'title', 'head', 'body', 'html', 'frameset', 'frame', 'iframe', 'noscript', 'noembed', 'xmp', 'plaintext', 'template', 'svg', 'math',
  'foreignObject', 'desc', 'mi', 'annotation-xml', 'applet', 'object', 'marquee', 'ruby', 'rt', 'rp', 'menu', 'address', 'center', 'image', 'isindex', 'meta', 'link',
  'base', 'area', 'wbr', 'embed', 'param', 'source', 'track', 'keygen', 'custom-el', 'X', 'DiV', 'sVg']
const ATTRS = ['class', 'id', 'href', 'src', 'style', 'title', 'data-x', 'xlink:href', 'xml:lang', 'definitionURL', 'viewBox', 'onclick', 'type', 'value', 'checked',
  'charset', 'http-equiv', 'content', 'encoding', 'CLASS', 'a', 'b']
const VALUES = ['', 'x', 'a b', '"q"', "'q'", '&amp;', '&notin;', '&notit;', '&#x41;', '&#0;', '<>', 'javascript:alert(1)', 'text/html', 'image/svg+xml', 'utf-8', 'windows-1252',
  'Content-Type', 'text/html; charset=iso-8859-2', '1', 'é', '日本', '\t\n']
const TEXT = ['hello', 'world', ' ', '\n', '\t', 'a&b', '&amp;', '&lt;', '&copy', '&copy;', '&#x1F600;', '&#128512;', '&#x110000;', '&#xD800;', '&#0;', '&#128;', '&nosuch;',
  '&AElig', '&ampx', '&notin', '<', '>', '"', "'", '\u0000', '\r\n', '\r', '\u000c', 'é', 'ß', '日本語', '😀', '\ufeff', 'x'.repeat(20), '</', '<!', '<?', '=']
const COMMENTS = ['<!-- c -->', '<!---->', '<!-->', '<!--->', '<!-- a -- b -->', '<!-- --!>', '<!--', '<?pi x?>', '<!x>', '</ >', '</>', '<!-- <!-- nested --> -->']
const DOCTYPES = ['<!DOCTYPE html>', '<!doctype html>', '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">',
  '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">', '<!DOCTYPE HTML PUBLIC "-//W3O//DTD W3 HTML Strict 3.0//EN//">', '<!DOCTYPE>', '<!DOCTYPE foo bar>',
  '<!DOCTYPE html SYSTEM "about:legacy-compat">', '<!DOCTYPE html PUBLIC', '']

function attrs() {
  const out = []
  for (let i = int(4); i > 0; i--) {
    const k = r()
    const name = pick(ATTRS)
    const v = pick(VALUES)
    if (k < 0.15) out.push(name)
    else if (k < 0.5) out.push(`${name}="${v.replace(/"/g, '&quot;')}"`)
    else if (k < 0.7) out.push(`${name}='${v.replace(/'/g, '')}'`)
    else if (k < 0.85) out.push(`${name}=${v.replace(/[\s"'>]/g, '') || 'x'}`)
    else out.push(pick([`${name}="unclosed`, `${name}=`, `"${name}"=x`, `${name} = "sp"`, `${name}="a"${name}="b"`, '/', `${name}=a"b`]))
  }
  return out.length ? ' ' + out.join(pick([' ', '  ', '\n', '\t', ''])) : ''
}
function node(depth) {
  const k = r()
  if (k < 0.3 || depth > 5) return pick(TEXT) + (chance(0.5) ? ' ' + pick(TEXT) : '')
  if (k < 0.37) return pick(COMMENTS)
  const tag = pick(TAGS)
  const open = `<${tag}${attrs()}${chance(0.08) ? ' /' : ''}>`
  const kids = Array.from({ length: int(4) }, () => node(depth + 1)).join('')
  const close = chance(0.7) ? `</${chance(0.1) ? pick(TAGS) : tag}${chance(0.05) ? ' x' : ''}>` : ''
  return open + kids + close
}
// Well-known misnesting and parser edge cases, written by hand.
const FIXED = [
  '', ' ', '<', '<p>', '</p>', '<a><p><a>x</a></p>', '<b><p>x</b>y</p>', '<b>1<p>2</b>3</p>', '<a><table><a>', '<table><td>x</table>', '<table>x<tr><td>y</table>',
  '<table><tr><td><table></table></td></tr>', '<select><option>a<select>b', '<select><input>', '<frameset><frame></frameset>x', '<html><frameset>', '<body><frameset>',
  '<svg><path d="M0"/><foreignObject><p>x</p></foreignObject></svg>', '<math><mi><svg><desc>x</desc></svg></mi></math>', '<svg><title><p>x</svg>', '<svg viewbox="0 0 1 1"><clippath>',
  '<math definitionurl="x"><annotation-xml encoding="text/html"><p>x</annotation-xml>', '<template><td>x</td></template>', '<template><template><tr>', '<textarea>\n\nx</textarea>',
  '<pre>\nx</pre>', '<listing>\n\nx', '<plaintext><b>x', '<script><!--<script></script>--></script>x', '<script>a</scrip', '<style><b></style>', '<title>&amp;<b></title>',
  '<noscript><p>x</noscript>', '<xmp><b>&amp;</xmp>', '<iframe><b></iframe>', '<image src=x>', '<isindex prompt="q">', '<body a=1><body b=2>', '<html a=1><html b=2>', '<head></head><p>x<head>',
  '<p><table>', '<ruby>a<rt>b<rp>c</ruby>', '<li>a<li>b<ul><li>c</ul>', '<dd>a<dt>b', '<h1>a<h2>b', '<button>a<button>b', '<form><form>x</form>', '<nobr>a<nobr>b',
  '<p><b><i><u><s>x</p>y', '<a href="a">1<a href="b">2', '&', '&#', '&#x', '&#X41', '&#65;&#x41;&#X41', '&notit; &notin; &not', '<div>&amp</div>', '<a title=&amp>',
  '<!DOCTYPE html><p>x', '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 3.2 Final//EN"><table><p>x', '\u0000<p>\u0000</p>', '<p>\r\nx\ry\r</p>', '<\u0000a>', '</\u0000>', '<p\nclass=x\n>y',
  '<meta charset="windows-1252"><p>x', '<!DOCTYPE html SYSTEM \'about:legacy-compat\'>', "<!DOCTYPE html PUBLIC 'p' 'sys'>", '<!DOCTYPE html PUBLIC "p"\'s\'>', '<!DOCTYPE html SYSTEM \'x', '<!DOCTYPE a PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "s">',
  '<svg><![CDATA[ a < b ]]></svg>', '<math><![CDATA[x]]', '<![CDATA[x]]>', '<head><noscript><link rel=x><meta charset=a><style></style><p>x</noscript>', '<head><noframes><b></noframes>', '<frameset><noframes>x</noframes></frameset><noframes>',
  '</br>', '<p></br>', '<head><base href=x><link><meta><title>t</title><script></script></head><head><body>', '<html><head></head><head><html x=1>', '<body><frameset></frameset>', '<frameset></frameset><frameset>', '<frameset><html a=1>',
  '<!DOCTYPE html PUBLIC"x" "y">', '<!DOCTYPE html SYSTEM"y">', "<!DOCTYPE html PUBLIC 'x'\"y\">", '<!DOCTYPE HTML x y>', '<!DOCTYPE html PUBLIC "x" SYSTEM>', '<!DOCTYPE html SYSTEM>', '<!DOCTYPE html PUBLIC>', '<!DOCTYPE html PUBLIC "x', '<!DOCTYPE html PUBLIC "x" "y', '<!DOCTYPE html SYSTEM "y" z>', '<!DOCTYPEhtml>', '<!DOCTYPE\u0000>', '<!DOCTYPE HtMl PuBlIc "-//W3C//DTD HTML 4.01//EN">',
  '<!-- a --!>b', '<!-- a --!', '<!--a--!x-->', '<!--a-- -->', '<!----!>', '<x/ y>', '<x/y>', '<a b=c/>', '<isindex action="/q" prompt="p" name="n">', '<form action=a><isindex>', '<head></head><title>t</title>', '<html><head></head>\n<body>', '<table><tbody></tbody><tfoot><tr></tfoot></table>',
  '<frameset><frameset></frameset><frame></frameset>', '&#xD83D;&#xDE00;', '&#x10FFFF;&#xFFFE;', '<p>&notin; &NotEqualTilde;', '<table><colgroup><col></colgroup><tbody><tr><td>', '<option><optgroup>', '<tr><td>x', '<td>y', '<math><annotation-xml encoding="application/xhtml+xml"><svg>',
  '<table><caption><table>', '<select><optgroup><option><optgroup>', '<ruby><rb>a<rtc>b<rt>c</ruby>', '<!DOCTYPE html><html><head></head><body></body></html><!-- after -->x', '<template><frame>', '<math><mtext><svg><foreignObject><p>', '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-2">x',
  // End of file and stray tags in the rarer parser phases.
  '<head><noscript>', '<head><noscript><br>', '<head><noscript></br>', '<head><noscript></x>', '<head><noscript><head>', '<head></x>', '<head></head></x>', '<head></head><html a=1>', '<head><html a=1>',
  '<script>x', '<style>x', '<textarea>x', '<table><colgroup>', '<table><colgroup>x', '<table><colgroup></col>', '<frameset></frameset></html><html x=1>', '<frameset></frameset></html><noframes>x</noframes>', '<frameset></frameset></html><p>',
  '<!d', '<!DOCTYPE', '<!DOCTYPE ', '<!DOCTYPE!', '<!DOCTYPE \u0000', '<!DOCTYPE a\u0000b>', '<!DOCTYPE a PUBLIC', '<!DOCTYPE a PUBLIC ', '<!DOCTYPE a PUBLIC "x"', '<!DOCTYPE a PUBLIC "x" ', '<!DOCTYPE a SYSTEM', '<!DOCTYPE a SYSTEM ', '<!DOCTYPE a SYSTEM "y"',
  '<!DOCTYPE a PUBLIC "x\u0000"', '<!DOCTYPE a SYSTEM \'y\u0000\'', '<!DOCTYPE a PUBLIC \'x>', '<!DOCTYPE a SYSTEM "y>', '<!DOCTYPE a PUBLIC "x" \'y>', '<!DOCTYPE a pUbLiC "x"', '<!DOCTYPE a sYsTeM "y"', '<!DOCTYPE a PUBLICx', '<!DOCTYPE a SYSTEMx',
  '<script><!--<script>x', '<script><!--<script></script>x', '<script><!--x-', '<script><!--x--', '<script><!--<s', '<script><!--</s', '<script><!--<script>-</script>', '<x \u0000=1>', '<x a=\u0000>', '<x a="\u0000">', '<x \'a=1>', '<a b c=">', '<![CDATA[', '<svg><![CDATA[x]', '<svg><![CDATA[x]]',
  '<div style="color: red; background: url(x); behavior: y; margin: 1px 2px; font: bold 1em serif">x</div>', '<p style="color: expression(alert(1))">x</p>', '<p style="border: 1px solid #fff; float: left; text-decoration: underline">', '<p style="cursor: pointer; display: none !important">', '<a href="javascript:x" style="color:#f00">', '<!DOCTYPEY ', '<!---<meta charset=latin2>'
]
const CONTAINERS = ['div', 'td', 'tr', 'table', 'select', 'textarea', 'title', 'script', 'svg', 'template', 'body', 'html', 'pre', 'plaintext']
const SER = [{}, { omit_optional_tags: false }, { quote_attr_values: 'always' }, { quote_char: "'" }, { minimize_boolean_attributes: false }, { use_trailing_solidus: true },
  { escape_lt_in_attrs: true, escape_rcdata: true }, { resolve_entities: false }, { strip_whitespace: true }, { alphabetical_attributes: true }, { sanitize: true },
  { inject_meta_charset: true }, { space_before_trailing_solidus: false, use_trailing_solidus: true }]

// Code points only (no lone surrogates, which Python cannot print, and no
// U+2028/U+2029, at which Mob 0.2.5's worker splits a Python answer).
const clean = (s) => s.toWellFormed().replace(/[\u2028\u2029]/g, ' ')
const latin1 = (s) => s.replace(/[^\u0000-\u00ff]/g, '?')
const doc = (n) => (chance(0.4) ? pick(DOCTYPES) : '') + Array.from({ length: n }, () => node(0)).join(chance(0.5) ? '' : '\n')

export function generate(seed) {
  r = rng(seed)
  const out = []
  const add = (op, html, options = null) => out.push([op, clean(html), options])
  for (const h of FIXED) { add('tree', h); add('fragment', h, { container: 'div' }); add('serialize', h, {}) }
  for (let i = 0; i < 1500; i++) add('tree', doc(1 + int(8)), chance(0.2) ? { scripting: true } : chance(0.1) ? { namespace: false } : null)
  for (let i = 0; i < 500; i++) add('fragment', doc(1 + int(5)), { container: pick(CONTAINERS) })
  for (let i = 0; i < 700; i++) add('serialize', doc(1 + int(8)), pick(SER))
  for (let i = 0; i < 300; i++) add('dom', doc(1 + int(6)))
  for (let i = 0; i < 150; i++) add('stream', latin1(doc(1 + int(5))), chance(0.3) ? { likely: pick(['utf-8', 'windows-1252', 'koi8-r']) } : null)
  for (let i = 0; i < 150; i++) add('module', doc(1 + int(5)), chance(0.5) ? { fragment: true, container: pick(CONTAINERS) } : null)
  for (let i = 0; i < 150; i++) add('walk', doc(1 + int(5)), { builder: pick(['etree', 'dom']) })
  for (let i = 0; i < 150; i++) add('encode', doc(1 + int(5)), { encoding: pick(['ascii', 'latin-1', 'utf-8', 'cp1252']), serializer: pick(SER) })
  // Tokenizer soup: the characters its states switch on, in random order.
  const SOUP = ['<', '>', '/', '!', '-', '--', '?', '=', '"', "'", '&', '#', 'x', ';', 'a', 'A', ' ', '\n', '[', ']', 'CDATA', 'DOCTYPE', 'PUBLIC', 'SYSTEM', 'script', 'style', 'svg', '\u0000', '`', '<!--', '-->', '</']
  for (let i = 0; i < 300; i++) add(pick(['tree', 'tree', 'fragment']), Array.from({ length: 5 + int(40) }, () => pick(SOUP)).join(''), { container: pick(CONTAINERS), scripting: chance(0.5) })
  for (let i = 0; i < 300; i++) {
    const head = pick(['', '<!---<meta charset=latin2>', '<meta charset="utf-8">', '<meta charset=windows-1252>', '<meta http-equiv="Content-Type" content="text/html; charset=koi8-r">', '\u00ef\u00bb\u00bf', '\u00fe\u00ff', '<meta charset="x-nope">', '<!-- --><meta charset=latin2>'])
    add('bytes', latin1(head + doc(1 + int(5))), chance(0.3) ? { transport: pick(['utf-8', 'iso-8859-1', 'shift_jis', 'bogus']) } : null)
  }
  for (const h of FIXED) add('builders', h, chance(0.3) ? { namespace: false } : null)
  for (let i = 0; i < 200; i++) add('builders', doc(1 + int(5)), chance(0.4) ? { container: pick(CONTAINERS) } : chance(0.2) ? { namespace: false } : null)
  for (const h of FIXED.filter((h) => h.includes('style=') || h.includes('<!DOCTYPE'))) for (const opts of SER) add('serialize', h, opts)
  for (const h of FIXED.filter((h) => h.includes('<!DOCTYPE') || h.includes('<meta'))) { add('dom', h); add('walk', h, { builder: 'dom' }); add('walk', h, { builder: 'etree' }); add('bytes', latin1(h)) }
  for (let i = 0; i < 60; i++) add('serialize', doc(1 + int(5)), { quote_attr_values: 'spec' })
  // Large documents, so one timing pass has enough work.
  for (let i = 0; i < 40; i++) add(pick(['tree', 'serialize']), doc(150 + int(250)), i % 2 ? {} : null)
  return out
}

export default {
  language: 'python',
  entry: 'mob_entry.py',
  function: 'run',
  goal: 'faster',
  inputs() {
    return generate(20261203)
  },
  benchInputs: 300,
  protect: ['mob_entry.py', 'six.pyc', 'webencodings/']
}
