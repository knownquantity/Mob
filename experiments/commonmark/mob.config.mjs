// The commonmark.js swarm run's contract, as a Mob config: the same 6,094
// generated documents, each rendered in the same four configurations.
// selftest.mjs copies this file next to the code and runs `mob init` on it.
import fs from 'node:fs'
const here = new URL('.', import.meta.url).pathname
export default {
  entry: 'lib/index.js',
  goal: 'faster',
  inputs: () => JSON.parse(fs.readFileSync(here + 'corpus.json', 'utf8')),
  run(cm, doc) {
    const render = (parser, renderer) => renderer.render(parser.parse(doc))
    return {
      html: render(new cm.Parser(), new cm.HtmlRenderer()),
      smart: render(new cm.Parser({ smart: true }), new cm.HtmlRenderer({ softbreak: '<br />' })),
      safe: render(new cm.Parser(), new cm.HtmlRenderer({ safe: true, sourcepos: true })),
      xml: render(new cm.Parser({ smart: true }), new cm.XmlRenderer({ sourcepos: true }))
    }
  },
  protect: ['corpus.json']
}
