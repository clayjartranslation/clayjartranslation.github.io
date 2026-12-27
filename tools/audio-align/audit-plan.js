/* Check all 365 readings for every narrator against the recordings and word timings.
   Usage: node tools/audio-align/audit-plan.js HF_DIR   (a clone of the audio dataset; LFS files not needed) */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..', '..'), hf = process.argv[2];
const api = require(path.join(root, 'js/bible-in-a-year.js'));
const read = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } };
const plan = read(path.join(root, 'data/bible-in-a-year.json'));
const remote = read(path.join(hf, 'index.json')), local = read(path.join(root, 'audio/drama-supplement/index.json'));
const books = {};
const book = (id) => books[id] || (books[id] = read(path.join(root, 'data/books', id + '.json')));
const hash = (c) => crypto.createHash('sha256').update(c.verses.map((v) => v.text).join('\n') + (c.title ? '\n' + c.title : '')).digest('hex').slice(0, 12);
const fallback = { drama_f: 'af_heart', drama_m: 'am_michael' };
let failures = 0;
for (const voice of ['af_heart', 'am_michael', 'drama_f', 'drama_m']) {
  const n = { days: 0, portions: 0, partial: 0, chosenVoice: 0, plainFallback: 0, unplayable: 0, untimed: 0, wordMismatch: 0, outOfOrder: 0, overlapsNextVerse: 0 };
  for (const day of plan.days) {
    const by = {};
    for (const k of ['ot', 'ps', 'pr', 'nt', 'ex']) for (const it of day[k] || []) by[it.book] = book(it.book);
    n.days++;
    for (const seg of api.dayPlaylist(day, by, {})) {
      n.portions++; if (!seg.fullChapter) n.partial++;
      const ch = by[seg.book].chapters.find((c) => c.n === seg.ch), h = hash(ch);
      seg.emptyVerses = ch.verses.filter((v) => !api.wordTokens(v.text).length).map((v) => v.v);
      const list = [[remote, voice, hf, voice]];
      if (fallback[voice]) list.push([local, voice, path.join(root, 'audio/drama-supplement'), 'local/' + voice], [remote, fallback[voice], hf, fallback[voice]]);
      let found = null;
      for (const [idx, v, dir, key] of list) {
        if ((((idx.voices[v] || {})[seg.book]) || {})[seg.ch] !== h) continue;
        const meta = read(path.join(dir, v, seg.book, seg.ch + '.json'));
        if (!meta) continue;
        const align = read(path.join(root, 'audio/align', key, seg.book, seg.ch + '.json'));
        if (meta.h !== h && !(align && align.h === h)) continue;
        const timed = api.alignedMeta({ ...meta, h }, align);
        const win = api.playbackWindow(seg, timed || meta);
        if (!win.playable) continue;
        found = { v, timed, win }; break;
      }
      if (!found) { n.unplayable++; continue; }
      found.v === voice ? n.chosenVoice++ : n.plainFallback++;
      if (!found.timed) { n.untimed++; continue; }
      const t = found.timed; let last = -1;
      for (const v of ch.verses) {
        if (v.v < seg.startV || v.v > seg.endV) continue;
        const words = api.wordTokens(v.text), row = t.words[v.v] || [];
        if (words.length !== row.length) { n.wordMismatch++; continue; }
        for (const [a, b] of row) { if (a < last || b < a) n.outOfOrder++; last = a; }
        if (row.length && (row[0][0] / 100 < found.win.start - 0.001 || (found.win.end != null && row[row.length - 1][0] / 100 >= found.win.end))) n.overlapsNextVerse++;
      }
    }
  }
  failures += n.unplayable + n.untimed + n.wordMismatch + n.outOfOrder + n.overlapsNextVerse;
  console.log(voice, JSON.stringify(n));
}
process.exitCode = failures ? 1 : 0;
