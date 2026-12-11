const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/app.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const excerpt = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert(a >= 0 && b > a, start);
  return source.slice(a, b);
};

const chapter = {n: 2}, book = {id: 'genesis'};
function transition({playing = true, deadline = 0, alreadyChained = false, autoNext = true, eoc = false} = {}) {
  const calls = [];
  const au = {active: true, advancing: false, mode: alreadyChained ? 'rec' : 'tts', rec: alreadyChained,
    book: book.id, ch: alreadyChained ? 2 : 1, playing, token: 0};
  const sl = {endAt: deadline, eoc};
  const location = {hash: '#/read/genesis/1'};
  const c = vm.createContext({au, sl, location, Date: {now: () => 1000}, settings: {autoNext},
    nextTarget: () => '#/read/genesis/2', chainRec: () => calls.push('chain'),
    startAudio: () => calls.push('start'), syncRecItems: () => calls.push('sync'),
    sleepFire: () => {calls.push('sleep'); sl.endAt = 0; au.playing = false;},
    sleepReset: () => {calls.push('clear sleep'); sl.eoc = false;},
    stopAudio: () => {calls.push('stop'); au.active = au.playing = false;},
    paintAll(){}, markBookmarks(){}, updatePlayer(){}, prepNarration(){}, markSpeaking(){},
    toast(){}, trackPosition(){}});
  vm.runInContext(excerpt('  function finishChapter()', '  function updatePlayer()') +
    excerpt('  function afterReaderRender(', '  // ---------- Where I left off'), c);
  return {au, sl, calls, location, finish: c.finishChapter, render: () => c.afterReaderRender(book, chapter)};
}
let t = transition();
t.finish(); t.render();
assert.equal(t.location.hash, '#/read/genesis/2');
assert.deepEqual(t.calls, ['chain', 'start']);
t = transition({alreadyChained: true});
t.finish(); t.au.playing = false; t.render();
assert.deepEqual(t.calls, ['chain', 'sync']);
assert.equal(t.au.playing, false);
t = transition();
t.finish(); t.au.playing = false; t.render();
assert.deepEqual(t.calls, ['chain', 'stop']);
t = transition();
t.finish(); t.sl.endAt = 999; t.render();
assert.deepEqual(t.calls, ['chain', 'sleep', 'stop']);
t = transition({deadline: 999}); t.finish();
assert.deepEqual(t.calls, ['sleep']);
assert.equal(t.location.hash, '#/read/genesis/1');
t = transition({eoc: true}); t.finish();
assert.deepEqual(t.calls, ['clear sleep', 'stop']);
t = transition({autoNext: false}); t.finish();
assert.deepEqual(t.calls, ['stop']);

function element(value) {return {value, hidden: false, textContent: '', events: {},
  addEventListener(type, fn) {this.events[type] = fn;}};}
const els = {'#plSleep': Object.assign(element('off'), {options: ['off','30','eoc','custom'].map(value => ({value}))}),
  '#plSleepCustom': element(), '#plSleepMin': element(''), '#plSleepErr': element(),
  '#plSleepGo': element(), '#plSleepLeft': element()};
const sleepCalls = [];
const sl = {endAt: 0, eoc: false}, au = {active: true, playing: true, mode: 'rec'};
let now = 1000;
const settings = {sleepChoice: 'custom', sleepCustom: 20};
const sleep = vm.createContext({au, sl, settings, $: id => els[id], audioEl: Object.assign(element(), {volume: 1}),
  document: element(), Date: {now: () => now}, updatePlayer(){}, saveSettings(){}, toast(){},
  setInterval: () => 1, clearInterval(){}, pauseAudio: () => {au.playing = false; sleepCalls.push('pause');}});
vm.runInContext(excerpt('  const SLEEP_FADE_MS', '  const DRAMA_SUPPLEMENT'), sleep);
assert.equal(els['#plSleepMin'].value, '20');
assert.equal(els['#plSleepCustom'].hidden, false);
els['#plSleepMin'].value = '601'; els['#plSleepGo'].events.click();
assert.equal(sl.endAt, 0);
assert.match(els['#plSleepErr'].textContent, /1 to 600/);
els['#plSleepMin'].value = '1'; els['#plSleepGo'].events.click();
assert.equal(settings.sleepCustom, 1);
assert.equal(sl.endAt, 61000);
now = 61000; sleep.sleepCheck();
assert.deepEqual(sleepCalls, ['pause']);
assert.equal(els['#plSleepLeft'].textContent, 'Sleep timer is off.');

assert.match(html, /id="plOpts" aria-label="Audio settings"/);
assert.match(html, /id="plAuto"> Autoplay next chapter/);
const catalog = vm.runInNewContext(excerpt('  const REC_VOICES =', '  const audioEl =') + '; ({REC_VOICES, REC_FALLBACK})');
assert.deepEqual({...catalog.REC_VOICES}, {
  am_michael: 'Single narration (male)', af_heart: 'Single narration (female)',
  drama_m: 'Dramatized (male narrator)', drama_f: 'Dramatized (female narrator)'
});
assert.deepEqual({...catalog.REC_FALLBACK}, {drama_f: 'af_heart', drama_m: 'am_michael'});
assert.match(source, /Playing '\s*\+ REC_VOICES\[e\.info\.voice\]/);
console.log('Original audio controls preserve narration choices, autoplay, pauses, and timed stops.');
