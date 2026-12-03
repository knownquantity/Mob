// MobBench task prettier: Mob's contract for Prettier 3.10.1. Every file of a
// pinned corpus of real source files (corpus.pinned.json: 18 popular
// repositories, 14 parsers) must format to exactly the same text, in two
// option sets; so must a sample of them under other parsers, a third option
// set, cursor and range formatting, hand-written edge cases, and the rest of
// the public API (doc printer, support info, utilities, the debug APIs).
// Inputs are [parser, text, mode] for formatting, or [op, ...] for the rest.
// The texts come from mob.corpus.json, which the task's prepare step writes
// from the pinned commits and checks against each file's sha256.
import fs from 'node:fs'

const MODES = {
  default: {},
  alt: { printWidth: 100, tabWidth: 4, useTabs: false, semi: false, singleQuote: true, trailingComma: 'none', bracketSpacing: false, arrowParens: 'avoid', proseWrap: 'always', quoteProps: 'consistent', endOfLine: 'lf' },
  third: { printWidth: 60, useTabs: true, experimentalTernaries: true, experimentalOperatorPosition: 'start', objectWrap: 'collapse', jsxSingleQuote: true, bracketSameLine: true, singleAttributePerLine: true, htmlWhitespaceSensitivity: 'ignore', vueIndentScriptAndStyle: true, embeddedLanguageFormatting: 'off', proseWrap: 'never', endOfLine: 'crlf', quoteProps: 'preserve', trailingComma: 'es5' }
}
// The other parsers each corpus parser's files can also go through.
const OTHER_PARSERS = { babel: ['acorn', 'espree', 'meriyah', 'babel-flow'], flow: ['babel-flow', 'flow'], typescript: ['babel-ts'], json: ['json5', 'jsonc', 'json-stringify'], markdown: ['mdx'], mdx: ['markdown'], html: ['angular', 'lwc', 'vue'], css: ['scss', 'less'], scss: ['css'], less: ['css'], yaml: ['yaml'], vue: ['html'], glimmer: ['glimmer'], graphql: ['graphql'] }

// Hand-written edge cases, by parser: parentheses, comments in odd places,
// and constructs the corpus is light on.
const SNIPPETS = {
  babel: [
    'a = (b, c);\n(a || b) ?? c;\n(a ?? b) || c;\n(-x) ** 2;\n(await x)();\nnew (foo())();\nnew (foo.bar)();\n(function () {})();\n(() => {})();\n(async () => {})``;\n({}).toString();\n(a, b) => ({ a, b });',
    'let x = /* a */ 1 /* b */ + /* c */ 2; // d\nfunction f(/* no params */) {}\nconst o = {\n  // leading\n  a: 1, // trailing\n  /* block */ b,\n};\nif (a) {\n  // only a comment\n} else /* x */ {\n}\n',
    '@decorator class A { @dec() static #p = 1; @a @b m() {} accessor x = 1; static { init(); } }',
    'label: for (const a of b) { if (a) continue label; else break label; }\ndo x++; while (x < 10)\nswitch (a) { case 1: case 2: { b(); break } default: }',
    'const fn = async function* () { yield* other(); for await (const x of y) {} };\nexport * as ns from "m";\nimport def, * as all from "m";\nimport json from "./x.json" with { type: "json" };',
    'a = b ? c ? d : e : f ? g : h;\nx = veryLongConditionExpression && anotherVeryLongConditionExpression ? someResultValueHere : otherwiseThisOtherResultValue;\nconst { a = 1, b: { c } = {}, ...rest } = obj;\n[a, , b = 2, ...c] = arr;',
    'const t = `line ${a + b} and ${`nested ${c}`}`;\nconst html = /* HTML */ `<div>${x}</div>`;\nconst css = css`color: red;`;\ngql`query { a }`;\nmarkdown`# title`;',
    '<div className="a" {...props} key={i}>{cond ? <A /> : <B />}{list.map((x) => <li key={x}>{x}</li>)}<>frag</></div>;',
    'x = a ** -b; y = !(a instanceof B); z = (a, b); w = typeof (() => {}); v = void 0, u = delete a[b];\nif ((a = b)) {}\nwhile ((m = re.exec(s)) !== null) {}',
    '#!/usr/bin/env node\n"use strict";\n// @flow\n/**\n * JSDoc\n * @param {string} a\n */\nexport default class extends Base {}'
  ],
  typescript: [
    'type A<T extends object = {}> = { readonly [K in keyof T]?: T[K] extends Function ? never : T[K] } & Partial<B>;\ninterface I extends J, K { (x: number): string; new (x: string): I; method?<T>(): void; [key: string]: unknown }',
    'enum E { A = 1 << 0, B = A | 2, "c" = 3 }\ndeclare global { interface Window { x: number } }\nnamespace N.M { export const x = 1 }\nabstract class C<T> implements D { private constructor(protected readonly a: T, public b?: number) { super() } abstract m(): void; declare y: string; override z!: number }',
    'function f(this: Window, ...rest: [a: string, b?: number]): asserts x is string {}\nlet v = <T,>(x: T) => x satisfies unknown as const;\nlet u: typeof import("m").X = null!;\ntype Tpl = `prefix-${string}`;\nexport type { A } from "./a";\nimport type B = require("b");',
    'const x = (a as any) as B;\nconst y = (<any>a).b;\nlet f: (a: (b: number) => void) => (c: string) => boolean;\ntype U = (A | B)[] | (keyof C)[] | readonly string[] | unique symbol;\nfunction g<const T extends readonly unknown[]>(x: T): T { return x }'
  ],
  css: [
    'a{color:red;;background:url( "x.png" )}\n@media screen and (min-width:100px),print{.a>.b~.c+.d{margin:0 auto!important}}\n@supports (display:grid) and (not (display:inline-grid)){.x{display:grid;grid-template-areas:"a b" "c d"}}',
    '/* comment */\n:root{--main-color:#ABCDEF;--empty:;--json: { "a": 1 }}\n.a::after{content:"\\201C"}\n@font-face{font-family:"F";src:url(a.woff2)format("woff2"),url(a.woff)format("woff")}\n.sel:is(.a,.b):where(:not(.c)){transition:all .3s cubic-bezier(.4,0,.2,1)}',
    '@import url("foo.css") screen;\n@charset "utf-8";\n@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360DEG)}}\n.a{width:calc(100% - (2*var(--gap,10px)));color:RGBA(0,0,0,.5)}\n@layer base,components;\n@container (min-width: 400px) { .card { display: flex } }'
  ],
  scss: ['$map:(key1:value1,key2:value2,key3:value3);\n@mixin m($a,$b:10px){width:$a;height:$b}\n.a{@include m(1px);&:hover{color:red}&-suffix{color:blue}#{$sel} &{x:y}}\n@each $k,$v in $map{.#{$k}{v:$v}}\n@if $a==1{b:c}@else if $a>2{d:e}@else{f:g}\n%placeholder{x:y}.b{@extend %placeholder;}\n@function f($x){@return $x*2}\n// line comment'],
  less: ['@var:~"escaped";\n.mixin(@a;@b:2){width:@a}\n.a{.mixin(1px;2px);&:extend(.b all);@media (min-width:768px){x:y}}\n@plugin "p";\n.guard when (@mode=dark){color:white}\n@r:{color:red};\n.c{@r();}\n// comment'],
  markdown: [
    '# Title\n\nSome *emphasis* and __strong__ and `code` and [link](http://x.com "t") and ![img](a.png).\n\n* item one\n* item two\n    * nested\n\n1) first\n2) second\n\n> quote\n> > nested quote\n\n```js\nconst x={a:1}\n```\n\n    indented code\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\nTerm<br>\nline  \nbreak\n\n[ref]: http://example.com\n\n---\n\n<div align="center">html</div>\n\n- [ ] task\n- [x] done\n\nFootnote[^1].\n\n[^1]: The note.',
    '---\ntitle: x\n---\n\nSetext\n======\n\nOther\n-----\n\n+ plus\n+ list\n\n***bold italic*** ~~strike~~ <https://auto.link> \\*escaped\\*\n\n<!-- prettier-ignore -->\n|  keep   | this |\n|-|-|\n\nA very long line of text that should be wrapped when prose wrap is set to always because it goes past the print width.\n\n$$\nmath\n$$\n'
  ],
  yaml: ['# comment\nkey:   value\nlist:\n- a\n-   b\nmap: {a: 1,   b: 2}\nseq: [1,2,3]\nmulti: |\n  line1\n  line2\nfolded: >-\n  a\n  b\nanchor: &a {x: 1}\nref: *a\n? complex\n: value\n---\nsecond: doc\n...\n', '%YAML 1.2\n---\n!!map {\n  ? !!str "a"\n  : !!int 1,\n}\nempty:\nquoted: "a\\tb"\nsingle: \'it\'\'s\'\n'],
  html: ['<!DOCTYPE html><html><head><title>t</title><style>body{margin:0}</style><script>var a=1</script></head><body><p>text <b>bold</b><br/>more</p><pre>  keep   spaces</pre><ul><li>a<li>b</ul><!-- comment --><textarea>  x </textarea><input disabled value="x"><button type=submit onclick="f()">go</button></body></html>', '<div\n  class="a   b"\n  style="color:red;background:blue"\n  data-x=\'1\'\n>\n<span> inline </span><span>adjacent</span>\n<template><slot name="x"></slot></template>\n<svg viewBox="0 0 1 1"><path d="M0 0L1 1"/></svg>\n<!-- prettier-ignore -->\n<div   keep   ="this"></div>\n</div>'],
  vue: ['<template>\n<div :class="{a:b}" @click="go(1)" v-for="(item,i) in items" :key="i" v-if="show">{{ item.name|filter }}</div>\n<comp v-model="x" #default="{ y }">{{y}}</comp>\n</template>\n<script setup lang="ts">\nimport {ref} from "vue"\nconst x=ref<number>(1)\n</script>\n<style scoped lang="scss">\n.a{.b{color:red}}\n</style>\n<i18n>{"en":{"a":"b"}}</i18n>'],
  angular: ['<div *ngFor="let item of items; trackBy: trackFn; let i = index" [class.active]="i===sel" (click)="select(item,$event)">{{item.name | uppercase}}</div>\n@if (user.isLoggedIn) {<p>Hi</p>} @else {<p>Login</p>}\n@for (item of items; track item.id) {<li>{{item}}</li>} @empty {<li>none</li>}\n<ng-container *ngTemplateOutlet="tpl; context: {$implicit: x}"></ng-container>'],
  glimmer: ['{{#if this.cond}}\n<Foo @bar={{this.baz}} {{on "click" this.go}} as |x|>{{x}}</Foo>\n{{else if other}}\n{{yield (hash a=1)}}\n{{else}}\n{{!-- comment --}}\n{{{raw}}}\n{{/if}}\n{{#each this.list key="id" as |item i|}}{{item}}{{/each}}'],
  graphql: ['query Q($a: Int = 1, $b: [String!]!) @dir { field(arg: $a) { ...Frag alias: other(x: {a: 1, b: [1,2]}) @include(if: true) } }\nfragment Frag on T { a b }\nmutation { m(input: {x: "y"}) { id } }\ntype T implements A & B @key(fields: "id") { id: ID! f(a: Int = 2): [T] @deprecated(reason: "x") }\n"""\ndescription\n"""\nenum E { A B }\ninput I { a: Int }\nunion U = A | B\nscalar S\nschema { query: Q }\nextend type T { x: Int }\ndirective @d(a: Int) repeatable on FIELD | OBJECT', 'subscription S { s }\n# comment\n{ a(b: """block""") }\ninterface I implements J { a: Int }'],
  json: ['{"a":1,"b":[1,2,{"c":null}],"d":"\\u00e9","e":-1.5e10, "f": true}', '// comment\n{\n  /* block */ "a": 1, // trailing\n  "b": [],\n}', '[]', '"string"', '{"a":{"b":{"c":{"d":{"e":{"f":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25]}}}}}}']
}

// The doc printer, on docs built from Prettier's own builders.
const DOCS = [
  ['group', [['text', 'a'], ['line'], ['text', 'b']]],
  ['group', [['text', 'function f('], ['indent', [['softline'], ['join', ', ', ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'cccccccccc']]]], ['softline'], ['text', ')']]],
  ['fill', [['text', 'word'], ['line'], ['text', 'word'], ['line'], ['text', 'wordwordwordwordwordwordwordwordwordwordwordwordwordwordwordwordwordwordword'], ['line'], ['text', 'w']]],
  ['concat', [['text', 'a'], ['hardline'], ['indent', [['text', 'b'], ['hardline'], ['text', 'c']]], ['literalline'], ['text', 'd'], ['lineSuffix', ' // s'], ['text', 'e'], ['breakParent']]],
  ['group', [['ifBreak', 'broken', 'flat'], ['line'], ['align', 4, [['text', 'x'], ['hardline'], ['text', 'y']]], ['dedentToRoot', [['text', 'z']]], ['trim'], ['cursor'], ['label', 'L', ['text', 'l']]]],
  ['conditionalGroup', [[['text', 'short']], [['text', 'long'], ['hardline'], ['text', 'form']]]]
]
const UTIL = [
  ['getStringWidth', 'abc'], ['getStringWidth', '日本語😀e\u0301'], ['getMaxContinuousCount', 'a```b``', '`'], ['getAlignmentSize', '\t  x', 4], ['getIndentSize', 'a\n\t  b', 2],
  ['skipWhitespace', 'a   b', 1], ['skipSpaces', 'a \t\nb', 1], ['skipNewline', 'a\r\nb', 1], ['skipToLineEnd', 'a // x\nb', 1], ['skipInlineComment', 'a /* c */ b', 2], ['skipTrailingComment', 'a // c\nb', 2],
  ['skipEverythingButNewLine', 'abc\ndef', 0], ['hasNewline', 'a\nb', 1], ['hasNewlineInRange', 'a\nb', 0, 3], ['hasSpaces', 'a  b', 1], ['isNextLineEmpty', 'a\n\nb', 0], ['isPreviousLineEmpty', 'a\n\nb', 3],
  ['getNextNonSpaceNonCommentCharacterIndex', 'a /* c */ // d\n b', 1], ['getNextNonSpaceNonCommentCharacter', 'a /* c */ x', 1], ['makeString', 'a\\"b\'c', '"'], ['getPreferredQuote', 'it\'s "x"', '"'], ['addLeadingComment'], ['addDanglingComment'], ['addTrailingComment']
]

export default {
  entry: 'src/index.js',
  goal: 'faster',
  inputs() {
    const files = JSON.parse(fs.readFileSync('mob.corpus.json', 'utf8'))
    const out = Object.keys(MODES).filter((m) => m !== 'third').flatMap((mode) => files.map((f) => [f.parser, f.text, mode]))
    // Every 4th file in the third option set; every 7th under other parsers;
    // every 11th with a cursor, a range, and the pragma checks.
    files.forEach((f, i) => {
      if (i % 4 === 0) out.push([f.parser, f.text, 'third'])
      if (i % 7 === 0) for (const parser of OTHER_PARSERS[f.parser] ?? []) out.push([parser, f.text, 'default'])
      if (i % 11 === 0) {
        out.push(['cursor', f.parser, f.text, Math.floor(f.text.length / 2)])
        out.push(['range', f.parser, f.text, Math.floor(f.text.length / 3), Math.floor((2 * f.text.length) / 3)])
        out.push(['pragma', f.parser, f.text])
      }
    })
    for (const [parser, list] of Object.entries(SNIPPETS)) for (const text of list) for (const mode of Object.keys(MODES)) {
      out.push([parser, text, mode])
      if (mode === 'default') { out.push(['debug', parser, text]); out.push(['cursor', parser, text, Math.floor(text.length / 3)]) }
    }
    for (const doc of DOCS) for (const printWidth of [80, 20, 5]) out.push(['doc', doc, printWidth])
    for (const call of UTIL) out.push(['util', ...call])
    for (const opts of [{}, { showDeprecated: true }]) out.push(['support', opts])
    return out
  },
  async run(prettier, input) {
    const [op, ...rest] = input
    if (rest.length === 2 && typeof rest[1] === 'string' && !['cursor', 'range', 'pragma', 'debug', 'doc', 'util', 'support'].includes(op)) {
      const [text, mode] = rest
      return prettier.format(text, { parser: op, ...MODES[mode] })
    }
    if (op === 'cursor') { const [parser, text, cursorOffset] = rest; return prettier.formatWithCursor(text, { parser, cursorOffset }) }
    if (op === 'range') { const [parser, text, rangeStart, rangeEnd] = rest; return prettier.format(text, { parser, rangeStart, rangeEnd }) }
    if (op === 'pragma') {
      const [parser, text] = rest
      return [await prettier.format(text, { parser, insertPragma: true }), await prettier.format(text, { parser, requirePragma: true }), await prettier.check(text, { parser })]
    }
    if (op === 'debug') {
      const [parser, text] = rest
      const parsed = await prettier.__debug.parse(text, { parser }, { massage: true })
      const doc = await prettier.__debug.printToDoc(text, { parser })
      // Not __debug.formatDoc: it prints group ids from a counter that carries
      // over from one input to the next.
      return [JSON.stringify(parsed.ast).length, (await prettier.__debug.printDocToString(doc, { parser })).formatted]
    }
    if (op === 'doc') {
      const [spec, printWidth] = rest
      const b = prettier.doc.builders
      const build = (d) => {
        if (typeof d === 'string') return d
        const [kind, ...a] = d
        switch (kind) {
          case 'text': return a[0]
          case 'concat': return a[0].map(build)
          case 'group': return b.group(a[0].map(build))
          case 'fill': return b.fill(a[0].map(build))
          case 'indent': return b.indent(a[0].map(build))
          case 'align': return b.align(a[0], a[1].map(build))
          case 'dedentToRoot': return b.dedentToRoot(a[0].map(build))
          case 'join': return b.join(a[0], a[1])
          case 'ifBreak': return b.ifBreak(a[0], a[1])
          case 'lineSuffix': return b.lineSuffix(a[0])
          case 'label': return b.label(a[0], build(a[1]))
          case 'conditionalGroup': return b.conditionalGroup(a[0].map((x) => x.map(build)))
          default: return b[kind]
        }
      }
      const doc = build(spec)
      const u = prettier.doc.utils
      return [prettier.doc.printer.printDocToString(doc, { printWidth, tabWidth: 2 }).formatted, u.willBreak(doc), u.canBreak(doc), JSON.stringify(u.stripTrailingHardline(u.removeLines(doc)))]
    }
    if (op === 'util') {
      const [name, ...args] = rest
      if (name.startsWith('add')) { const node = { comments: [] }; prettier.util[name](node, { value: 'c' }); return JSON.stringify(node) }
      return prettier.util[name](...args)
    }
    if (op === 'support') {
      const info = await prettier.getSupportInfo(rest[0])
      return [info.languages.map((l) => `${l.name}:${l.parsers.join(',')}`), info.options.map((o) => `${o.name}:${o.type}`)]
    }
    throw new Error(`unknown input ${op}`)
  },
  benchInputs: 105,
  protect: ['package.json', 'mob.corpus.json', 'corpus.pinned.json']
}
