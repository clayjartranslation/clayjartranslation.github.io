const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');

assert.match(app, /const mdEm = \(s\) => String\(s\)\.replace/);
assert.match(app, /mdEm\(esc\(x\.text\)\)/);
assert.match(app, /sheetText'\)\.innerHTML = mdEm\(esc\(note\.text\)\)/);
assert.doesNotMatch(app, /sheetText'\)\.textContent = note\.text/);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mdEm = (s) => String(s).replace(/\*([^*<>\n]+)\*/g, '<i>$1</i>');

assert.strictEqual(
  mdEm(esc('Hebrew *Terach*; the meaning is uncertain.')),
  'Hebrew <i>Terach</i>; the meaning is uncertain.'
);
assert.strictEqual(
  mdEm(esc('Greek *logos*, “word.” Also *Petros*.')),
  'Greek <i>logos</i>, “word.” Also <i>Petros</i>.'
);
assert.strictEqual(mdEm(esc('No asterisks here.')), 'No asterisks here.');
assert.strictEqual(mdEm(esc('A lone * mark')), 'A lone * mark');
assert.strictEqual(mdEm(esc('*<script>alert(1)</script>*')), '<i>&lt;script&gt;alert(1)&lt;/script&gt;</i>');

const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
assert.ok(Number(sw.match(/cjt-v(\d+)/)[1]) >= 341);

const ch = {
  n: 1,
  title: 'A title{A}',
  paras: [1],
  verses: [{ v: 1, text: 'I saw a sign{b},\nand I heard it{AA}.' }],
  notes: [
    { m: 'a', ref: '1:1', text: 'Title note' },
    { m: 'b', ref: '1:1', text: 'First verse note' },
    { m: 'AA', ref: '1:1', text: 'Second verse note' },
  ],
};
const meta = { id: 'test', translated: [1], chapterCount: 1 };
const book = { name: 'Test', chapters: [ch] };
const buttons = [];
const opened = [];
const spoken = [];
const context = {
  loadCatalog: async () => ({ books: [meta] }),
  loadBook: async () => book,
  setTitle() {},
  render(html) {
    for (const [, marker, label] of html.matchAll(/class="fn" data-m="([a-z]+)"[^>]*>([a-z]+)<\/button>/gi)) {
      buttons.push({ dataset: { m: marker }, label, addEventListener(event, handler) {
        assert.strictEqual(event, 'click');
        this.click = handler;
      } });
    }
  },
  main: { querySelectorAll: () => buttons },
  openSheet: (note) => opened.push(note),
  writeLast() {},
  afterReaderRender() {},
  window: { scrollTo() {} },
  SPEECH: true,
  book,
  ch,
  au: { active: true, c: 0, token: 0 },
  settings: { rate: 1 },
  markSpeaking() {},
  updatePlayer() {},
  pickVoice: () => null,
  SpeechSynthesisUtterance: function (text) { this.text = text; },
  synth: { speak: (utterance) => spoken.push(utterance.text) },
};

async function testNarrationAndReader() {
  const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end));
  await vm.runInNewContext(`
    ${section('  const esc =', '  const fold =')}
    ${section('  async function reader(', '  // ---------- Footnote sheet')}
    ${section('  function chunkText(', '  const itemEl =')}
    ${section('  function speakNow(', '  function stepForward(')}
    au.items = buildItems(book, ch);
    for (au.i = 0; au.i < au.items.length; au.i++) speakNow();
    reader('test', 1);
  `, context);
  assert.deepStrictEqual(spoken, ['Test, chapter 1.', 'A title', 'I saw a sign, and I heard it.']);
  assert.deepStrictEqual(buttons.map((button) => button.label), ['A', 'b', 'AA']);
  buttons.forEach((button) => button.click());
  assert.deepStrictEqual(opened, ch.notes);
}

testNarrationAndReader().then(() => console.log('footnote italics, narration and reader tests passed')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
