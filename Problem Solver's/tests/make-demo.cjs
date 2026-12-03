// Builds one self-contained demo file (fake backend + PS Pulse inlined) that opens straight in Chrome.
// Run: node "Problem Solver's/tests/make-demo.cjs" [out.html]
const fs = require('node:fs');
const path = require('node:path');

const here = __dirname;
const out = process.argv[2] || path.join(here, 'ps-pulse-demo.standalone.html');
const inline = file => `<script>\n${fs.readFileSync(file, 'utf8').replace(/<\/script/gi, '<\\/script')}\n</script>`;
const html = fs.readFileSync(path.join(here, 'ps-pulse-demo.html'), 'utf8')
  .replace('<script src="ps-pulse-fixtures.js"></script>', () => inline(path.join(here, 'ps-pulse-fixtures.js')))
  .replace('<script src="../PS_Pulse.user.js"></script>', () => inline(path.join(here, '..', 'PS_Pulse.user.js')));
if (/<script src=/.test(html)) throw new Error('a script was not inlined');
fs.writeFileSync(out, html);
console.log(`Wrote ${out} (${Math.round(html.length / 1024)} KB)`);
