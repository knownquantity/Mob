// MobBench task pygments: Mob's contract for Pygments 2.21.0. For about 30
// languages, every piece of code must lex to exactly the same tokens and
// highlight to exactly the same HTML, terminal and LaTeX output.
// Inputs are [op, lexer, code, options] (see mob_entry.py). The generator
// takes a seed: the recording uses 20261203, the hidden holdout other,
// secret seeds. Code is generated from hand-written fragments, never from
// Pygments' own example files, which stay hidden.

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

// Fragments per lexer: short pieces of real-looking code, including odd and
// broken ones.
const F = {
  python: ['def f(a, b=1, *args, **kw):\n    return a + b', 'class C(Base, metaclass=M):\n    """Doc."""\n    x: int = 0', '@decorator\nasync def g():\n    await x', 'import os, sys\nfrom . import y as z', 'x = [i**2 for i in range(10) if i % 2]', "s = f'{a!r:>10} {b}' + r'\\d' + b'\\x00'", 'try:\n    pass\nexcept (A, B) as e:\n    raise\nfinally:\n    del x', 'lambda x: x if x else None  # comment', 'match p:\n    case [x, *rest]:\n        print(x)', '0x1F + 0o17 + 0b101 + 1_000.5e-3j', "'''unterminated", 'print("a\\tb", end="")', 'with open(p) as f, g:\n    yield from f', 'type X = list[int]', '@'],
  'python-console': ['>>> 1 + 1\n2', '>>> def f():\n...     pass\n...\n>>> f()', '>>> raise ValueError("x")\nTraceback (most recent call last):\n  File "<stdin>", line 1, in <module>\nValueError: x', '>>> print("hi")\nhi'],
  javascript: ['function f(a, b = 1, ...rest) { return a + b }', 'const x = { a: 1, "b": [2, 3], [k]: `t ${v} t` }', 'class A extends B { #p = 1; static m() {} get x() {} }', 'let re = /a[b-c]+\\/d/gi; x = a / b / c', 'async () => { await import("x") }', '// comment\n/* block\n comment */', 'for (const [k, v] of Object.entries(o)) if (k) continue', "x ??= y?.z ?? 0n; 0xFF; 1e-7; .5", 'export default function* g() { yield 1 }', '<div>jsx?</div>', '`unterminated ${'],
  typescript: ['interface I<T> { a?: T; readonly b: string[] }', 'type U = A | B & C; enum E { X = 1, Y }', 'function f<T extends object>(x: T): keyof T { return x as any }', 'declare module "m" { export const x: number }', 'abstract class C implements I { private constructor(public a: number) { super() } }', '@Component({ s: 1 }) class D {}'],
  coffeescript: ['square = (x) -> x * x', 'class A extends B\n  constructor: (@a) ->\n    super()', 'list = [1..10]\nfor i in list when i % 2\n  console.log "#{i}"', '###\nblock\n###', 'x = if a then b else c'],
  c: ['#include <stdio.h>\n#define MAX(a, b) ((a) > (b) ? (a) : (b))', 'int main(int argc, char **argv) {\n  printf("%d\\n", argc);\n  return 0;\n}', 'struct s { unsigned long x : 3; } *p = &v;', 'static inline void f(void) { goto end; end: ; }', "char c = '\\n'; float f = 1.5e3f; long l = 0x7FFFUL;", '/* comment */ // line\n#if defined(X)\n#endif', 'typedef enum { A, B } E;'],
  cpp: ['template <typename T>\nclass V : public B<T> {\npublic:\n  V() = default;\n};', 'auto f = [&](int x) mutable -> int { return x; };', 'namespace n { using std::vector; }', 'std::cout << R"(raw\nstring)" << u8"x" << std::endl;', 'constexpr int x = 1\'000; co_await y;', 'int* p = new int[10]; delete[] p;', 'operator<=>(const A&) const noexcept = default;'],
  java: ['public class A<T> extends B implements C {\n  private static final int X = 1;\n}', '@Override\npublic String toString() { return "A" + x; }', 'try (var r = new R()) { } catch (IOException | E e) { throw e; }', 'List<String> l = new ArrayList<>(); l.forEach(System.out::println);', 'record P(int x, int y) {}', 'switch (x) { case 1 -> y(); default -> z(); }', 'char c = \'\\u0041\'; long l = 0b1010L; double d = 1.0e10d;', 'String t = """\n  text block\n  """;'],
  kotlin: ['fun main(args: Array<String>) { println("Hi ${args.size}") }', 'data class P(val x: Int, var y: String?)', 'val f = { x: Int -> x * 2 }\nwhen (x) { in 1..10 -> a() else -> b() }', 'suspend fun g() = coroutineScope { }', 'object O : I by impl'],
  scala: ['object Main extends App { println("hi") }', 'case class P(x: Int)\nx match { case P(1) => () case _ => }', 'def f[A <: B](xs: List[A]): Int = xs.map(_ + 1).sum', 'val s = s"$x ${y + 1}"; implicit val i: Int = 0', 'trait T { self: U => }'],
  groovy: ['def f = { x -> x * 2 }\nprintln "${f(2)}"', 'class A { String name }\nnew A(name: "x")', 'def m = [a: 1, b: 2]\nm.each { k, v -> println k }', '#!/usr/bin/env groovy'],
  go: ['package main\n\nimport "fmt"', 'func main() {\n\tfmt.Println("hi")\n}', 'type S struct {\n\tA int `json:"a"`\n}', 'go func() { ch <- 1 }()\nselect { case x := <-ch: _ = x }', 'var x = map[string][]int{"a": {1, 2}}', 'func (s *S) M[T any](t T) (int, error) { defer f(); return 0, nil }', 'x := 0x1p-2 + 1_000i'],
  rust: ['fn main() {\n    println!("{}", 1);\n}', 'pub struct S<\'a, T: Clone> { x: &\'a T }', 'impl<T> Tr for S<T> where T: Copy { fn f(&self) -> Option<T> { None } }', 'let v: Vec<u8> = vec![0u8; 10]; let s = r#"raw "str""#;', 'match x { Some(1..=5) | None => {}, _ => unreachable!() }', '#[derive(Debug)]\nenum E { A(i32), B { x: f64 } }', 'unsafe { *p = b\'x\' as u8 }; async move {}.await;', "'label: loop { break 'label; }"],
  ruby: ['x = %r{a#{b}c}i', 'y = %Q{text #{1 + 2}}', 'z = %w(a b) + %i[c d]', ':"sym#{x}"', '/re#{x}g/m =~ s', '`echo #{cmd}`', 'def f(a, b = 1, *c, d:, **e, &blk)\n  yield a\nend', 'class A < B\n  attr_accessor :x\nend', 'x = %w[a b c].map { |s| s.upcase }', 'puts "#{x} and #{y + 1}"\nputs \'single\'', '<<~HEREDOC\n  text #{1}\nHEREDOC', 'h = { a: 1, "b" => 2, :c => 3 }', 'x =~ /re(?<n>g)ex/i ? $1 : nil', 'module M; end; __END__\ndata', '%r!a#{b}c!i', '%Q|x #{y} \\| z|', '%x/ls #{d}/', '%!plain #{s}!', "%r'\\d+'"],
  php: ['<?php\necho "Hello $name {$a[1]}";\n?>', '<?php function f(int $a, ?string $b = null): array { return []; }', '<?php class A extends B implements C { public function __construct(private int $x) {} }', '<html><?= $x ?></html>', '<?php $x = fn($y) => $y * 2; match($z) { 1 => "a", default => "b" };', "<?php // comment\n# also\n/* block */"],
  html: ['<!DOCTYPE html>\n<html lang="en">\n<head><title>T</title></head>', '<div class="a" id=b data-x=\'y\'>text &amp; more</div>', '<script>\nvar x = 1 < 2;\n</script>', '<style>\nbody { color: red }\n</style>', '<!-- comment -->', '<img src="x.png" alt="">', '<p>unclosed <b>bold', '<a href="javascript:void(0)" onclick="f()">x</a>'],
  xml: ['<?xml version="1.0" encoding="UTF-8"?>\n<root xmlns:a="u">', '<a:el attr="v">text</a:el>', '<![CDATA[ <raw> ]]>', '<!DOCTYPE note SYSTEM "n.dtd">', '<empty/>', '<!-- c -->', '&entity; &#123;'],
  css: ['body { margin: 0; color: #fff; }', '.a > .b + .c ~ d:hover::before { content: "\\201C"; }', '@media (max-width: 600px) { .x { display: none !important } }', '@import url("x.css");', ':root { --main: calc(100% - 2px); }', '@font-face { font-family: "F"; src: url(f.woff2) format("woff2") }', 'a[href^="http"] { transform: rotate(45deg) }'],
  scss: ['$color: red;\n.a { color: $color; &:hover { color: blue } }', '@mixin m($x) { width: $x }\n.b { @include m(10px) }', '@each $i in 1, 2 { .c-#{$i} { z-index: $i } }', '// line comment'],
  less: ['@c: red;\n.a { color: @c; .b; }', '.m(@x) when (@x > 1) { width: @x }', '@import (reference) "x";'],
  json: ['{"a": 1, "b": [true, false, null], "c": {"d": "e\\u00e9"}}', '[1, -2.5e10, "x"]', '{"unterminated": ', '{\n  "k": "v",\n}', '"just a string"', '{"a":{"b":{"c":{"d":[[[]]]}}}}'],
  yaml: ['a: |+\n  keep\n\nb: >-\n  strip\n  folded\nc: |2\n    indented', 'key: "esc\\n\\t"\n- [a, {b: c}]', '%YAML 1.2\n%TAG ! tag:x:\n--- !t\nx: !!str 1', 'key: value\nlist:\n  - a\n  - b: c', '---\nanchor: &a {x: 1}\nref: *a\n...', 'text: |\n  multi\n  line\nfolded: >\n  a\n  b', '# comment\n"quoted": \'single\'', '? complex key\n: value', '!!binary |\n  R0lGOD'],
  toml: ['[table]\nkey = "value"\nnum = 1_000', '[[arr]]\nx = [1, 2]\ndt = 1979-05-27T07:32:00Z', 'inline = { a = 1, b = "x" }', "lit = '''\nraw\n'''"],
  bash: ['#!/bin/bash\nset -euo pipefail', 'for f in *.txt; do\n  echo "$f ${f%.txt}"\ndone', 'if [[ -n "$x" && $y -gt 1 ]]; then exit 1; fi', 'f() { local a=$1; return $((a + 1)); }', 'cat <<EOF\nheredoc $x\nEOF', 'x=$(ls | grep -v foo) && echo `date` || true', "arr=(a b 'c d'); echo ${arr[@]}"],
  console: ['$ ls -la\ntotal 0\n$ echo hi\nhi', '# apt install x\nReading...', 'user@host:~$ git status\nOn branch main'],
  powershell: ['Get-ChildItem -Path . | Where-Object { $_.Length -gt 1kb }', 'function F([string]$a) { Write-Host "x $a" }', '$h = @{ a = 1 }; foreach ($k in $h.Keys) { }', '<# block #>'],
  batch: ['@echo off\nset X=1\nif "%X%"=="1" goto :end\n:end', 'for %%f in (*.txt) do echo %%f', 'rem comment\n:: also'],
  sql: ["SELECT a, COUNT(*) AS n FROM t WHERE x = 'y' GROUP BY a HAVING n > 1;", 'CREATE TABLE t (id INTEGER PRIMARY KEY, name VARCHAR(10) NOT NULL);', 'INSERT INTO t VALUES (1, "a"), (2, NULL);', '-- comment\n/* block */ UPDATE t SET x = x + 1;', 'WITH c AS (SELECT 1) SELECT * FROM c JOIN d ON c.a = d.b;', 'DROP TABLE IF EXISTS "quoted name";'],
  postgresql: ["SELECT $1::int, 'x'::text, E'\\n' FROM t;", 'CREATE FUNCTION f() RETURNS int AS $$ BEGIN RETURN 1; END $$ LANGUAGE plpgsql;', 'SELECT * FROM t WHERE a @> ARRAY[1] AND b ~* \'re\';'],
  mysql: ['SELECT `col` FROM `db`.`t` LIMIT 10;', 'SET @x = 1; SELECT @x;', "INSERT INTO t VALUES (b'1010', x'FF', 'a\\'b');"],
  ini: ['[section]\nkey = value\n; comment', '# comment\n[a.b]\nx=1\ny = "q"', 'name: colon style'],
  docker: ['FROM node:22 AS build\nWORKDIR /app\nCOPY . .\nRUN npm ci && npm run build', 'ENV A=1 B="two"\nEXPOSE 8080\nCMD ["node", "x.js"]', 'ARG V\nLABEL k=v'],
  nginx: ['server {\n  listen 80;\n  location / {\n    proxy_pass http://x;\n  }\n}', 'http { include mime.types; gzip on; }'],
  diff: ['--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n-old\n+new\n context', 'diff --git a/x b/x\nindex 1..2 100644', 'Only in a: b'],
  perl6: ['my $x = q{a {nested} b};', 'say Q:to/END/;\ntext\nEND', '#`{ embedded {comment} }', 'my @a = <a b c>; rx{ a+ <[b..d]> }', 'grammar G { token TOP { <x>+ } }', 'my %h = :a(1), :b<two>;\nsub f(Int $x --> Str) { "$x" }', 'm:g/a/; s:2nd[a] = "b"; tr/a/b/', 'q:to«EOT»;\nx\nEOT', '#|( pod {decl} )\nclass C {}'],
  perl: ['print <<~EOT;\n  indented $x\n  EOT', 'my $s = <<\'RAW\';\nno $interp\nRAW', 's{a}{b}g; tr/a-z/A-Z/; y/x//d', 'qw(a b c); qq{x $y}; q[z]', '__END__\ndata', 'my @a = (1, 2); my %h = (a => 1);\nprint "$a[0] $h{a}\\n";', 'sub f { my ($x) = @_; return $x =~ s/a/b/gr; }', 'use strict; use warnings;\nopen(my $fh, "<", $f) or die "x: $!";', 'my $re = qr/^\\d+$/; foreach my $i (0..10) { next unless $i }', '=pod\n\ndoc\n\n=cut', '<<"END";\nheredoc\nEND']
}
const LEXERS = Object.keys(F)
// Every other language defined in the same lexer modules, run on mixed
// fragments, so their rules are exercised too.
const OTHER = 'apacheconf aspectj augeas caddyfile ceylon cfengine3 clojure clojurescript cython dpatch dart desktop dg dtd earl-grey execline fancy fish golo googlesql gosu gst haml ioke jasmin jsonld juttle kal kconfig lighttpd livescript doscon mask nestedtext nodejsrepl numpy objective-j pacmanconf pig pkgconfig plpgsql psql postgres-explain pwsh-session properties psysh pug python2 py2tb pytb registry rql rbcon sarl sass scaml singularity slurm sqlite3 squidconf systemd tcsh tcshcon termcap terminfo terraform tsql unixconfig urlencoded vue wdiff xslt xtend zephir'.split(' ')
const FILTERS = [['keywordcase', { case: 'upper' }], ['keywordcase', { case: 'capitalize' }], ['whitespace', { spaces: true, tabs: true, newlines: true }], ['whitespace', { spaces: '.', wstokentype: false }],
  ['highlight', { names: ['x', 'foo', 'self'] }], ['codetagify', { codetags: 'XXX TODO' }], ['codetagify', {}], ['gobble', { n: 2 }], ['tokenmerge', {}], ['symbols', { lang: 'isabelle' }], ['symbols', { lang: 'latex' }],
  ['raiseonerror', {}], ['shout', {}], ['shout', { x: 1 }]]
const NOISE = ['\n', '\t', '    ', ' ', '\r\n', '{', '}', '(', ')', '[', ']', '"', "'", '`', '/*', '*/', '//', '#', '<!--', '\\', '$', '@', '%', ';', '日本語', 'é', '😀', '\u0000', '\u000c', '0x', '1e', '.', '=>', '<<']

function code(lexer, n) {
  const own = F[lexer]
  const parts = []
  for (let i = 0; i < n; i++) {
    const k = r()
    if (k < 0.75 || lexer === 'python-console') parts.push(pick(own))
    else if (k < 0.85) parts.push(pick(F[pick(LEXERS)]))
    else parts.push(Array.from({ length: 1 + int(6) }, () => pick(NOISE)).join(''))
  }
  let text = parts.join(pick(['\n', '\n\n', '\n', ' ']))
  if (chance(0.15) && lexer !== 'python-console') { const at = int(text.length); text = text.slice(0, at) + pick(NOISE) + text.slice(at) }
  // Pygments 2.21.0's python-console lexer never finishes on a traceback
  // that is cut short, so console sessions are never cut.
  if (chance(0.1) && lexer !== 'python-console') text = text.slice(0, int(text.length + 1))
  if (chance(0.05)) text = text.replace(/\n/g, '\r\n')
  return text + (chance(0.8) ? '\n' : '')
}

const HTML_OPTS = [{}, { linenos: 'table' }, { linenos: 'inline', linenostart: 7, linenostep: 2 }, { noclasses: true }, { hl_lines: [1, 3] }, { anchorlinenos: true, linenos: 'table', lineanchors: 'L' },
  { wrapcode: true, cssclass: 'hl' }, { nowrap: true }, { full: true, title: 'T & t' }, { lineseparator: '<br>' }, { style: 'monokai', noclasses: true }, { linespans: 'l', filename: 'f.txt' }]
const LEX_OPTS = [{}, {}, { stripnl: false }, { stripall: true }, { tabsize: 4 }, { ensurenl: false }]

// Code points only: no lone surrogates (Python cannot print them), and no
// U+2028/U+2029, at which Mob 0.2.5's worker splits a Python answer.
const clean = (s) => s.toWellFormed().replace(/[\u2028\u2029]/g, ' ')

export function generate(seed) {
  r = rng(seed)
  const out = []
  const add = (op, lexer, text, options = null) => out.push([op, lexer, clean(text), options])
  for (const lexer of LEXERS) for (const frag of F[lexer]) add('tokens', lexer, frag)
  for (const lx of [...LEXERS, ...OTHER]) add('meta', lx, '')
  for (const style of ['default', 'monokai', 'friendly', 'nope']) add('style', style, '')
  add('term', 'python', 'x = 1\n', { formatter: { style: 'nope' } })
  const NAMES = ['x.py', 'a.js', 'b.ts', 'c.c', 'e.cpp', 'F.java', 'g.kt', 'h.scala', 'i.go', 'j.rs', 'k.rb', 'Rakefile', 'l.php', 'n.xml', 'o.css', 'p.scss', 'q.json', 'r.yaml', 's.toml', 't.sh', '.bashrc', 'u.ps1', 'v.bat', 'x.ini', 'Dockerfile', 'nginx.conf', 'y.diff', 'a.pyw', 'c.unknownext']
  const MIMES = ['text/x-python', 'application/javascript', 'text/x-csrc', 'text/x-c++src', 'text/x-java', 'text/x-go', 'text/rust', 'text/x-ruby', 'text/x-php', 'text/html', 'text/css', 'application/json', 'text/x-yaml', 'application/x-sh', 'text/x-sql', 'text/x-diff', 'text/x-perl', 'text/nope']
  for (const name of NAMES) add('lookup', 'filename', name)
  for (const mime of MIMES) add('lookup', 'mimetype', mime)
  const CLAIMERS = ['desktop', 'systemd', 'registry', 'singularity', 'objective-j', 'numpy', 'execline', 'googlesql', 'python', 'python2', 'perl', 'perl6', 'php', 'html', 'xml', 'bash', 'ruby', 'c', 'cpp', 'sql', 'tsql', 'mysql', 'jasmin', 'xslt', 'css', 'javascript', 'json', 'go', 'rust', 'diff', 'ini', 'docker', 'groovy', 'scala', 'dtd', 'console']
  for (let i = 0; i < 300; i++) { const lx = pick(LEXERS); add('analyse', lx, code(lx, 1 + int(4)), { lexers: CLAIMERS }) }
  for (const style of ['default', 'monokai', 'friendly']) for (const prefix of ['', '.hl', 'pre.x, div']) add('styles', style, prefix)
  for (let i = 0; i < 1500; i++) { const lx = pick(LEXERS); add('tokens', lx, code(lx, 1 + int(6)), chance(0.3) ? { lexer: pick(LEX_OPTS) } : null) }
  for (let i = 0; i < 600; i++) { const lx = pick(OTHER); add('tokens', lx, code(pick(LEXERS), 1 + int(6))) }
  for (let i = 0; i < 200; i++) { const lx = pick(LEXERS); add('tokens', lx, code(lx, 1 + int(4)), { filters: Array.from({ length: 1 + int(2) }, () => pick(FILTERS)) }) }
  for (let i = 0; i < 700; i++) { const lx = pick(LEXERS); add('html', lx, code(lx, 1 + int(6)), { formatter: pick(HTML_OPTS), lexer: pick(LEX_OPTS) }) }
  for (let i = 0; i < 250; i++) { const lx = pick(LEXERS); add('term', lx, code(lx, 1 + int(5)), { formatter: { style: pick(['default', 'monokai', 'friendly']), linenos: chance(0.3) } }) }
  for (let i = 0; i < 150; i++) { const lx = pick(LEXERS); add('truecolor', lx, code(lx, 1 + int(4)), { formatter: { style: pick(['default', 'monokai', 'friendly']), linenos: chance(0.3) } }) }
  for (let i = 0; i < 150; i++) { const lx = pick(['python', 'c', 'java', 'bash', 'ruby']); add('latex', lx, code(lx, 1 + int(3)).replace(/x/, '|\\textbf{x}|'), { formatter: { escapeinside: '||', linenos: chance(0.5) } }) }
  for (let i = 0; i < 150; i++) { const lx = pick(LEXERS); add(pick(['tokens', 'html']), lx, code(lx, 1 + int(4)), { bytes: pick(['utf-8', 'latin-1']), lexer: { encoding: pick(['guess', 'utf-8', 'latin-1']) }, formatter: pick([{}, { encoding: 'utf-8' }]) }) }
  for (const name of ['html', 'latex', 'terminal256', '256', 'truecolor', 'tex', 'x.html', 'y.tex', 'nope', 'z.unknown']) add('lookup', 'formatter', name)
  for (let i = 0; i < 250; i++) { const lx = pick(LEXERS); add('latex', lx, code(lx, 1 + int(5)), { formatter: pick([{}, { linenos: true }, { full: true }, { commandprefix: 'X' }, { texcomments: true }]) }) }
  // LaTeX escapes inside code, and the rest of the public API.
  for (let i = 0; i < 120; i++) { const lx = pick(LEXERS); let c = code(lx, 1 + int(3)); for (let k = int(3); k > 0; k--) { const at = int(c.length + 1); c = c.slice(0, at) + pick(['|\\textbf{x}|', '|$\\alpha$|', '|', '||', '|\\emph{a|b}|']) + c.slice(at) } add('embed', lx, c, { formatter: pick([{}, { linenos: true }, { commandprefix: 'Y' }]) }) }
  const TOKENS = ['Token', 'Token.Name', 'Token.Name.Builtin', 'Name.Builtin.Pseudo', 'Keyword', 'Token.Keyword.Constant', 'Literal.String.Doc', 'String', 'Text', 'Token.Nope.Deeper', 'Error', '']
  for (let i = 0; i < 60; i++) add('token', pick(TOKENS), pick(TOKENS))
  const MODELINES = ['# vim: set ft=python :', '/* vim: syntax=c */', 'x\ny\n// ex: filetype=javascript', 'vi:ft=ruby', '# vim:noet', '', 'a\nb\nc\nd\ne\nf\n# vim: ft=perl', '  vim: set ts=2 ft=go sw=2 :', 'vim600: ft=sql']
  for (const m of MODELINES) for (const opts of [{}, { max_lines: 2 }]) add('util', 'modeline', chance(0.5) ? m : 'code\n' + m, opts)
  add('util', 'filters', '')
  for (let i = 0; i < 20; i++) add('util', 'lines', Array.from({ length: int(8) }, () => pick(['a', 'b', 'c', 'it\'s', '"q"', '\\', 'é'])).join(' '), { raw: chance(0.5), indent: int(3), seen: chance(0.5) ? ['a'] : [] })
  for (const cats of ['Lu', 'Lu Ll', 'Nd Pc Mn', 'Zs Cc', 'So Sk Sm Sc']) add('util', 'unicode', cats)
  // Large inputs, so one timing pass has enough work.
  for (let i = 0; i < 60; i++) { const lx = LEXERS[i % LEXERS.length]; add(pick(['tokens', 'html']), lx, code(lx, 60 + int(120)), { formatter: {} }) }
  // Long repetitive inputs.
  for (const lx of LEXERS) add('tokens', lx, pick(['(', '"', '/*', '{', '<', '#', "'"]).repeat(300 + int(500)))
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
  protect: ['mob_entry.py']
}
