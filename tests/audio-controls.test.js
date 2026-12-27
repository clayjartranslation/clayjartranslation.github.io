const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const dubs = require('../js/audio-dubs.js');
const { isDub } = dubs;
const source = fs.readFileSync('js/app.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const excerpt = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert(a >= 0 && b > a, start);
  return source.slice(a, b);
};

const chapter = {n: 2}, book = {id: 'genesis'};
function transition({playing = true, deadline = 0, alreadyChained = false, autoNext = true, eoc = false, dub = false, dubNext = false} = {}) {
  const calls = [];
  const au = {active: true, advancing: false, mode: alreadyChained ? 'rec' : 'tts', rec: dub ? {voice: "dub_es_419"} : alreadyChained,
    book: book.id, ch: alreadyChained ? 2 : 1, playing, token: 0};
  const sl = {endAt: deadline, eoc};
  const location = {hash: '#/read/genesis/1'};
  const c = vm.createContext({isDub, dubs, dubCatalog: dubNext ? {voices: {dub_es_419: {genesis: {2: "aaaa1111bbbb"}}}} : null, au, sl, location, Date: {now: () => 1000}, settings: {autoNext},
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
t = transition({dub: true}); t.finish();
assert.deepEqual(t.calls, ['stop']);
assert.equal(t.location.hash, '#/read/genesis/1');
t = transition({dub: true, dubNext: true}); t.finish(); t.render();
assert.deepEqual(t.calls, ['chain', 'start']);
assert.equal(t.location.hash, '#/read/genesis/2');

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

const biay = require('../js/bible-in-a-year.js');
const src = fs.readFileSync('js/bible-in-a-year.js', 'utf8');
const biaySlice = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + a.length));
async function checkReadingPlanSleep() {
  let clock = 0, expiry = 0;
  const labels = [];
  const timer = biay.createSleepTimer(() => clock, s => labels.push(s), () => expiry++);
  assert.equal(timer.start('custom','1.5'), false);
  assert.equal(timer.start('custom','0'), false);
  assert.equal(timer.start('custom','601'), false);
  assert.equal(timer.start('25'), false);
  assert.equal(timer.start('custom','600'), true);
  assert.equal(labels.at(-1), 'Sleep in 600:00');
  clock = 35999999; assert.equal(timer.check(), false);
  clock++; assert.equal(timer.check(), true);
  assert.equal(timer.check(), false);
  assert.equal(expiry, 1);
  assert.equal(timer.start('15'), true);
  assert.equal(labels.at(-1), 'Sleep in 15:00');
  timer.clear();
  assert.equal(timer.start('portion'), true);
  assert.equal(timer.check(false), false);
  assert.equal(timer.check(true), true);
  assert.equal(expiry, 2);

  const audio = {pauseCalls: 0, playCalls: 0, pause() { this.pauseCalls++; }, play() { this.playCalls++; }};
  const player = {token: 0, i: 0, advancing: false, playing: true, list: [{},{}]};
  let release;
  const raceTimer = biay.createSleepTimer(() => clock, () => {}, () => c.pausePlay());
  const c = vm.createContext({player, sleep: raceTimer, navigator: {}, ensureAudio: () => audio,
    readSettings: () => ({}), site: 'cjt', stopClock(){}, updateUi(){}, nowEl: () => null,
    resolveAudio: () => new Promise(resolve => {release = resolve;})});
  vm.runInContext(biaySlice('    async function playIndex(', '    function prefetch(') +
    biaySlice('    function pausePlay()', '    function resumePlay()'), c);
  assert.equal(raceTimer.start('custom','1'), true);
  const playing = c.playIndex(1, true);
  assert.equal(player.pendingIndex, 1);
  assert.equal(player.advancing, true);
  clock += 60000;
  // The next portion lookup completes after the deadline. No interval callback is needed to catch it.
  release({voice:'af_heart'});
  await playing;
  assert.equal(player.pendingIndex, 1, 'Resume must still know which portion was loading');
  assert.equal(player.playing, false);
  assert.equal(player.advancing, false);
  assert.equal(audio.pauseCalls, 1);
  assert.equal(audio.playCalls, 0);

  assert.match(src, /id="biaySleepMin"[^>]*min="1"\s+max="600"/);
  assert.match(src, /id="biayPlayDay">Play today’s readings/);
  console.log('Original reading-plan sleep timers pause pending transitions without replaying a portion.');
}
checkReadingPlanSleep().catch(err => { console.error(err); process.exitCode = 1; });

async function checkColdChapterResume() {
  async function scenario(mode) {
    const next = {id: 'genesis', ch: {n: 2}};
    const state = {active: true, playing: true, mode: 'rec', rec: {url: 'genesis-1.opus'}, token: 0, pendingSeek: 3};
    const audio = {src: 'genesis-1.opus', paused: true, played: [],
      pause(){this.paused = true;}, play(){this.paused = false; this.played.push(this.src); return Promise.resolve();}};
    let resolve;
    const sleepState = {endAt: 0};
    const entry = {info: null, done: false, promise: new Promise(r => {resolve = r;})};
    const c = vm.createContext({
      isDub, settings: {}, au: state, audioEl: audio, navigator: {}, recFor: () => entry, SPEECH: false, updatePlayer(){}, toast(){},
      sl: sleepState, Date: {now: () => 1000}, sleepFire() {sleepState.endAt = 0; c.pauseRec();},
      startAudio(fromVerse, seek) {
        assert.equal(fromVerse, 2);
        assert.equal(seek, 3);
        state.playing = true;
        return c.startNarration(next, fromVerse);
      },
      playRec(newInfo, fromVerse){
        assert.equal(fromVerse, 2);
        state.rec = newInfo;
        audio.src = newInfo.url;
        return audio.play();
      }
    });
    vm.runInContext(excerpt('  function startNarration(ctx, fromVerse)', '  const recTimes =') +
      excerpt('  function pauseRec()', '  function stopRec()'), c);
    assert.equal(c.startNarration(next, 2), true);
    if (mode === 'resume') {
      c.pauseRec();
      c.resumeRec();
      assert.deepEqual(audio.played, [], 'Resuming an uncached chapter must not replay the previous chapter');
    }
    if (mode === 'pause') c.pauseRec();
    if (mode === 'timer') sleepState.endAt = 999;
    entry.info = {url: 'genesis-2.opus'};
    entry.done = true;
    resolve(entry.info);
    await entry.promise;
    await Promise.resolve();
    const shouldPlay = mode === 'resume' || mode === 'continue';
    assert.deepEqual(audio.played, shouldPlay ? ['genesis-2.opus'] : []);
    assert.equal(state.playing, shouldPlay);
  }
  for (const mode of ['continue','resume','pause','timer']) await scenario(mode);
  console.log('Cold narration begins or resumes only the correct chapter and respects pause and sleep.');
}
checkColdChapterResume().catch(err => { console.error(err); process.exitCode = 1; });
