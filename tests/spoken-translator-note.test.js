const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const chapter = JSON.parse(fs.readFileSync('data/books/genesis.json', 'utf8')).chapters[0];
assert.equal(chapter.verses.find(v => v.v === 16).text, 'God made the two great lights: the greater light to rule the day and the lesser light to rule the night,{l} and also the stars.');
const note = chapter.notes.find(x => x.m === 'l');
assert.match(note.text, /greater light is the sun.*lesser light is the moon/);
const source = fs.readFileSync('js/app.js', 'utf8');
const part = source.slice(source.indexOf('  let currentSpokenNote'), source.indexOf('  function openSheet'));
let pausedMain = 0;
let media;
class FakeAudio {
  constructor(url) { this.url=url; this.events={}; media=this; }
  addEventListener(key, cb) { this.events[key]=cb; }
  play() {this.started=true; return Promise.resolve();}
  pause(){this.paused=true;}
}
const ctx = vm.createContext({Audio:FakeAudio,window:{Audio:FakeAudio},au:{playing:true},pauseAudio(){pausedMain++;}});
vm.runInContext(part, ctx);
assert.match(ctx.spokenNoteButton('genesis',1,note), /data-spoken-note/);
assert.equal(ctx.spokenNoteButton('genesis',2,note), '');
assert.equal(ctx.spokenNoteButton('exodus',1,note), '');
assert.equal(ctx.spokenNoteButton('genesis',1,{...note,m:'k'}), '');
const button={events:{},addEventListener(key,cb){this.events[key]=cb;}};
ctx.bindSpokenNote(button);
button.events.click();
assert(media.started);
assert.equal(pausedMain,1);
assert.equal(media.url,'audio/translator-notes/genesis-1-16.mp3');
media.events.ended();
assert(media.paused);
assert.match(button.textContent,/Listen/);
assert(fs.statSync(media.url).size>1000);
