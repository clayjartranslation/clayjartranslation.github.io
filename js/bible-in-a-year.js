/* Bible in a Year: today's readings (Old Testament, Psalms, Proverbs, New Testament,
   and the extra books) and the whole 365-day plan from data/bible-in-a-year.json. "Today" is the date in
   America/New_York on the reader's clock; ?d=MM-DD shows another day. February 29 uses
   the February 28 portion. Continuous play walks that day's portions in order and
   stops at the last one. No third-party scripts, no tracking. */
(function (factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined') api.mount();
})(function () {
  'use strict';

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var KINDS = [['ot', 'Old Testament'], ['ps', 'Psalms'], ['pr', 'Proverbs'], ['nt', 'New Testament'], ['ex', 'Extra books']];
  var CJT_REC = 'https://huggingface.co/datasets/pdoggjoe/clay-jar-translation-audio/resolve/main/';
  var CTB_REC = 'https://huggingface.co/datasets/pdoggjoe/clay-jar-treasure-audio/resolve/main/';
  var REC_FALLBACK = { drama_f: 'af_heart', drama_m: 'am_michael' };
  var SETTINGS_KEY = { cjt: 'cjt-settings', ctb: 'ctb-settings' };
  var CACHE_VERSION = 'cjt-v373';
  var NARRATION_LABELS = {am_michael: 'Single narration (male)', af_heart: 'Single narration (female)',
    drama_m: 'Dramatized (male narrator)', drama_f: 'Dramatized (female narrator)'};
  var SLEEP_PRESETS = [5, 10, 15, 30, 45, 60, 90];

  function createSleepTimer(now, changed, expired) {
    var deadline = null, endOfPortion = false;
    function active() { return deadline !== null || endOfPortion; }
    function clear() {
      deadline = null;
      endOfPortion = false;
      changed('');
    }
    function check(portionEnded) {
      if (!active()) return false;
      var left = deadline === null ? Infinity : deadline - now();
      if (left <= 0 || (endOfPortion && portionEnded)) {
        clear();
        expired();
        return true;
      }
      if (!endOfPortion) {
        var seconds = Math.ceil(left / 1000);
        changed('Sleep in ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
      }
      return false;
    }
    function start(choice, minutes) {
      if (choice === 'off') { clear(); return true; }
      if (choice === 'portion') {
        deadline = null;
        endOfPortion = true;
        changed('Sleep at the end of this portion');
        return true;
      }
      var raw = String(choice === 'custom' ? minutes : choice).trim();
      var n = /^\d+$/.test(raw) ? Number(raw) : NaN;
      if (!(n >= 1 && n <= 600) || (choice !== 'custom' && SLEEP_PRESETS.indexOf(n) < 0)) return false;
      endOfPortion = false;
      deadline = now() + n * 60000;
      check(false);
      return true;
    }
    return {start: start, clear: clear, check: check, active: active};
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function nyToday(now) {
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now || new Date());
      var o = {};
      parts.forEach(function (p) { o[p.type] = p.value; });
      return { key: o.month + '-' + o.day, year: +o.year };
    } catch (e) {
      var d = now || new Date();
      return { key: String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), year: d.getFullYear() };
    }
  }
  function niceDate(key, year) {
    var m = +key.slice(0, 2), d = +key.slice(3);
    var dt = new Date(Date.UTC(year, m - 1, d, 12));
    var wd = dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    return wd + ', ' + MONTHS[m - 1] + ' ' + d;
  }
  function shortDate(key) { return MONTHS[+key.slice(0, 2) - 1].slice(0, 3) + ' ' + (+key.slice(3)); }

  function chapterVerseCount(book, ch) {
    if (!book || !Array.isArray(book.chapters)) return 0;
    var c = book.chapters.filter(function (x) { return x.n === ch; })[0];
    return c && Array.isArray(c.verses) ? c.verses.length : 0;
  }

  function bookNameOf(book, id) { return (book && book.name) || id; }

  function segmentLabel(book, id, ch, startV, endV, lastV) {
    var name = bookNameOf(book, id);
    if (startV <= 1 && endV >= lastV) return name + ' ' + ch;
    if (startV === endV) return name + ' ' + ch + ':' + startV;
    return name + ' ' + ch + ':' + startV + '–' + endV;
  }

  function expandItem(item, book) {
    var segments = [];
    if (!item) return segments;
    var ch = Number(item.ch) || 1;
    var v = Number(item.v) || 1;
    var remaining = Number(item.verses);
    if (!remaining || remaining < 1) {
      var n0 = chapterVerseCount(book, ch);
      remaining = Math.max(0, n0 - v + 1);
    }
    var guard = 0;
    while (remaining > 0 && guard < 200) {
      guard += 1;
      var n = chapterVerseCount(book, ch);
      if (!n || v > n) break;
      var take = Math.min(remaining, n - v + 1);
      if (take <= 0) break;
      segments.push({
        book: item.book,
        bookName: bookNameOf(book, item.book),
        ch: ch,
        startV: v,
        endV: v + take - 1,
        lastV: n,
        fullChapter: v === 1 && (v + take - 1) >= n,
        label: segmentLabel(book, item.book, ch, v, v + take - 1, n),
        portionLabel: item.label || ''
      });
      remaining -= take;
      ch += 1;
      v = 1;
    }
    return segments;
  }

  function kindLabelFor(bookId, catalog) {
    if (bookId === 'psalms') return 'Psalms';
    if (bookId === 'proverbs') return 'Proverbs';
    var books = catalog && catalog.books;
    if (books) {
      for (var i = 0; i < books.length; i++) {
        if (books[i].id === bookId) return books[i].division || '';
      }
    } else if (catalog && catalog[bookId]) {
      var b = catalog[bookId];
      if (typeof b === 'string') return b;
      if (b && b.division) return b.division;
    }
    return '';
  }

  function portionGroups(day, catalog) {
    var groups = [];
    if (!day) return groups;
    KINDS.forEach(function (k) {
      (day[k[0]] || []).forEach(function (item) {
        var label = kindLabelFor(item.book, catalog) || k[1];
        var last = groups[groups.length - 1];
        if (last && last.kind === k[0] && last.kindLabel === label) last.items.push(item);
        else groups.push({ kind: k[0], kindLabel: label, items: [item] });
      });
    });
    return groups;
  }

  function dayPlaylist(day, booksById, catalog) {
    var list = [];
    if (!day) return list;
    KINDS.forEach(function (k) {
      (day[k[0]] || []).forEach(function (item) {
        var segs = expandItem(item, booksById && booksById[item.book]);
        segs.forEach(function (s) {
          s.kind = k[0];
          s.kindLabel = kindLabelFor(s.book, catalog) || k[1];
          list.push(s);
        });
      });
    });
    return list;
  }

  function clipDuration(meta) {
    if (!meta) return null;
    if (meta.d != null && meta.d !== '') return Number(meta.d);
    if (meta.dur != null && meta.dur !== '') return Number(meta.dur);
    if (meta.duration != null && meta.duration !== '') return Number(meta.duration);
    return null;
  }

  function clipTimes(meta, startV, endV) {
    if (!meta || !meta.v) return null;
    var start = meta.v[String(startV)];
    if (start == null || start === '') return null;
    var end = meta.v[String(Number(endV) + 1)];
    if (end == null || end === '') end = clipDuration(meta);
    return { start: Number(start), end: end == null || end === '' || isNaN(Number(end)) ? null : Number(end), timed: true };
  }

  // Word timings come from audio/align/*.json: every displayed word force-aligned
  // to the recording itself (tools/audio-align). Nothing here estimates a duration.
  var WORD_TOKEN = /[^\s\u2014\u2013]+[\u2014\u2013]*|[\u2014\u2013]+/g;
  function wordTokens(text) { return String(text).replace(/\{[a-z]+\}/g, '').match(WORD_TOKEN) || []; }

  // Recording metadata with verse cues replaced by the measured word timings.
  // Returns null when the timing file does not belong to this text and recording.
  function alignedMeta(meta, align) {
    if (!meta || !align || !align.w || align.h !== meta.h) return null;
    var d = clipDuration(meta);
    if (d != null && Math.abs(d - align.dur) > 1) return null;
    var out = { h: meta.h, d: align.dur, v: {}, e: {}, words: {}, sp: meta.sp, aligned: true };
    Object.keys(align.w).forEach(function (v) {
      var row = align.w[v];
      if (!row.length) return;
      out.words[v] = row;
      out.v[v] = row[0][0] / 100;
      out.e[v] = row[row.length - 1][1] / 100;
    });
    ['intro', 'title'].forEach(function (k) {
      var row = align[k];
      if (!row || !row.length) return;
      out[k] = row[0][0] / 100;
      out.words[k] = row;
    });
    return out;
  }

  // Index of the word being spoken in one verse, or -1 before it starts or well after it ends.
  function wordAt(row, currentTime) {
    var t = (Number(currentTime) + 0.04) * 100, k = -1;
    if (!row || isNaN(t)) return -1;
    for (var i = 0; i < row.length && row[i][0] <= t; i++) k = i;
    if (k === row.length - 1 && k >= 0 && t > row[k][1] + 60) return -1;
    return k;
  }

  function timingsOrdered(meta, startV, endV) {
    if (!meta || !meta.v) return false;
    var prev = -Infinity, have = 0;
    for (var v = startV; v <= endV; v++) {
      var ts = meta.v[String(v)];
      if (ts == null || ts === '' || isNaN(Number(ts))) continue;
      ts = Number(ts);
      if (ts < prev - 0.001) return false;
      prev = ts;
      have += 1;
    }
    return have > 0;
  }

  // iPhone Safari cannot seek reliably inside these Ogg Opus files: it can report
  // the requested time while playing audio from somewhere else. So a partial
  // reading is never reached by seeking. Its own Opus packets are copied into a
  // new small file that begins and ends exactly at the portion (no re-encoding).
  var OGG_CRC = (function () {
    var table = [];
    for (var i = 0; i < 256; i++) {
      var r = i << 24;
      for (var j = 0; j < 8; j++) r = (r & 0x80000000) ? (r << 1) ^ 0x04c11db7 : r << 1;
      table.push(r >>> 0);
    }
    return table;
  })();

  function oggPackets(bytes) {
    var packets = [], parts = [], at = 0, serial = 0, granule = 0;
    while (at + 27 <= bytes.length) {
      if (bytes[at] !== 0x4f || bytes[at + 1] !== 0x67 || bytes[at + 2] !== 0x67 || bytes[at + 3] !== 0x53) return null;
      var view = new DataView(bytes.buffer, bytes.byteOffset + at), segments = bytes[at + 26], body = at + 27 + segments;
      serial = view.getUint32(14, true);
      granule = view.getUint32(6, true) + view.getUint32(10, true) * 4294967296;
      for (var i = 0; i < segments; i++) {
        var len = bytes[at + 27 + i];
        parts.push(bytes.subarray(body, body + len));
        body += len;
        if (len < 255) { packets.push(joinBytes(parts)); parts = []; }
      }
      if (body > bytes.length) return null;
      at = body;
    }
    return { packets: packets, serial: serial, lastGranule: granule };
  }

  function joinBytes(list) {
    var size = 0, at = 0;
    list.forEach(function (b) { size += b.length; });
    var out = new Uint8Array(size);
    list.forEach(function (b) { out.set(b, at); at += b.length; });
    return out;
  }

  // Samples (at 48 kHz) held by one Opus packet, from its first bytes (RFC 6716).
  function opusSamples(packet) {
    var config = packet[0] >> 3, code = packet[0] & 3, size;
    if (config < 12) size = [480, 960, 1920, 2880][config % 4];
    else if (config < 16) size = [480, 960][config % 2];
    else size = [120, 240, 480, 960][config % 4];
    return size * (code === 0 ? 1 : code === 3 ? packet[1] & 63 : 2);
  }

  function oggPage(packets, flags, granule, serial, seq) {
    var lacing = [];
    packets.forEach(function (p) {
      for (var n = p.length; n >= 255; n -= 255) lacing.push(255);
      lacing.push(p.length % 255);
    });
    var head = new Uint8Array(27 + lacing.length), view = new DataView(head.buffer);
    head.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
    view.setUint32(6, granule % 4294967296, true);
    view.setUint32(10, Math.floor(granule / 4294967296), true);
    view.setUint32(14, serial, true);
    view.setUint32(18, seq, true);
    head[26] = lacing.length;
    head.set(lacing, 27);
    var page = joinBytes([head].concat(packets)), crc = 0;
    for (var i = 0; i < page.length; i++) crc = ((crc << 8) ^ OGG_CRC[((crc >>> 24) ^ page[i]) & 255]) >>> 0;
    new DataView(page.buffer).setUint32(22, crc, true);
    return page;
  }

  // The part of an Ogg Opus file from "start" to "end" seconds (end null: to the
  // end of the file). Returns null if the file cannot be read.
  function clipOggOpus(bytes, start, end) {
    var ogg = oggPackets(bytes);
    if (!ogg || ogg.packets.length < 3 || String.fromCharCode.apply(null, ogg.packets[0].subarray(0, 8)) !== 'OpusHead') return null;
    var preSkip = ogg.packets[0][10] | (ogg.packets[0][11] << 8);
    var audio = ogg.packets.slice(2), at = [0];
    audio.forEach(function (p, i) { at.push(at[i] + opusSamples(p)); });
    var from = Math.round(start * 48000) + preSkip;
    var to = end == null ? ogg.lastGranule : Math.min(ogg.lastGranule, Math.round(end * 48000) + preSkip);
    if (!(to > from)) return null;
    var first = 0;
    while (first + 1 < audio.length && at[first + 1] <= from - 3840) first++;   // 80 ms for the decoder to settle
    var skip = from - at[first];
    var opusHead = ogg.packets[0].slice();
    opusHead[10] = skip & 255; opusHead[11] = skip >> 8;
    var pages = [oggPage([opusHead], 2, 0, ogg.serial, 0), oggPage([ogg.packets[1]], 0, 0, ogg.serial, 1)];
    var group = [], done = false;
    for (var i = first; i < audio.length && !done; i++) {
      group.push(audio[i]);
      done = at[i + 1] >= to || i === audio.length - 1;
      if (done || group.length === 25) {
        pages.push(oggPage(group, done ? 4 : 0, (done ? Math.min(to, at[i + 1]) : at[i + 1]) - at[first], ogg.serial, pages.length));
        group = [];
      }
    }
    return joinBytes(pages);
  }

  // The same timings measured from the start of the clip instead of the chapter.
  function shiftMeta(meta, start, end) {
    function time(t) { return t == null || t === '' ? t : Math.round((Number(t) - start) * 100) / 100; }
    function each(map, fn) { var out = {}; Object.keys(map || {}).forEach(function (k) { out[k] = fn(map[k]); }); return out; }
    var out = Object.assign({}, meta, { v: each(meta.v, time) });
    var d = end != null ? end : clipDuration(meta);
    if (d != null) out.d = time(d);
    if (meta.e) out.e = each(meta.e, time);
    if (meta.words) out.words = each(meta.words, function (row) {
      return row.map(function (w) { return [w[0] - Math.round(start * 100), w[1] - Math.round(start * 100)]; });
    });
    ['intro', 'title'].forEach(function (k) { if (meta[k] != null) out[k] = time(meta[k]); });
    if (meta.sp) out.sp = meta.sp.map(function (x) { return [time(x[0]), x[1]]; });
    return out;
  }

  function cue(meta, v) {
    var t = meta && meta.v ? meta.v[String(v)] : null;
    return (t == null || t === '' || isNaN(Number(t))) ? null : Number(t);
  }

  // Where one portion starts and stops in its chapter recording. A partial
  // reading never falls back to the whole chapter: if its boundaries cannot be
  // located, it is marked unplayable so another narration can be used.
  // Full chapters play from the start of the file (with the spoken intro) until
  // the native "ended" event, so the last words are never cut off.
  function playbackWindow(seg, meta) {
    var whole = { start: 0, end: null, timed: false, playable: true };
    if (seg.fullChapter) return whole;
    var bad = { start: 0, end: null, timed: false, playable: false };
    if (!meta || !meta.v) return bad;
    var cued = Object.keys(meta.v).map(Number).filter(function (v) { return cue(meta, v) != null; }).sort(function (a, b) { return a - b; });
    var inside = cued.filter(function (v) { return v >= seg.startV && v <= seg.endV; });
    var before = cued.filter(function (v) { return v < seg.startV; });
    var after = cued.filter(function (v) { return v > seg.endV; });
    if (!inside.length || !timingsOrdered(meta, seg.startV, seg.endV)) return bad;
    var first = inside[0], last = inside[inside.length - 1];
    var next = after.length ? after[0] : null;
    if (!meta.aligned) {
      // Verse cues only: a missing boundary cue is acceptable only for a verse with no text.
      var empty = seg.emptyVerses || [], v;
      for (v = seg.startV; v < first; v++) if (empty.indexOf(v) < 0) return bad;
      var stop = next == null ? (seg.lastV || seg.endV) + 1 : next;
      for (v = seg.endV + 1; v < stop; v++) if (empty.indexOf(v) < 0) return bad;
    }
    if (next != null && cue(meta, next) <= cue(meta, first)) return bad;
    var from = cue(meta, first), start = 0, end = null;
    if (seg.startV > 1) {
      var prevEnd = before.length && meta.aligned ? meta.e[String(before[before.length - 1])] : null;
      start = from - 0.15;
      if (prevEnd != null) start = Math.max(start, Math.min(prevEnd + 0.06, from - 0.02));
      else if (before.length) start = Math.max(start, cue(meta, before[before.length - 1]) + (from - cue(meta, before[before.length - 1])) * 0.7);
      start = Math.max(0, start);
    }
    if (next != null) {
      end = cue(meta, next);
      // Stop in the pause after the last word, before the next verse begins.
      if (meta.aligned) end = Math.max(Math.min(meta.e[String(last)] + 0.3, end - 0.08), Math.min(meta.e[String(last)], end));
    }
    return { start: start, end: end, timed: true, playable: true };
  }

  function shouldAdvanceAtTime(currentTime, clipEnd, playing) {
    if (!playing || clipEnd == null || clipEnd === '') return false;
    var t = Number(currentTime), end = Number(clipEnd);
    if (isNaN(t) || isNaN(end)) return false;
    // Wait until the next verse's timestamp, not 50ms early, so the last
    // words of this portion are not cut off.
    return t >= end;
  }

  function portionItems(meta, startV, endV) {
    var items = [];
    if (startV <= 1 && meta && meta.intro != null && meta.intro !== '') items.push({ kind: 'intro', v: 0 });
    if (startV <= 1 && meta && meta.title != null && meta.title !== '') items.push({ kind: 'title', v: 0 });
    for (var v = startV; v <= endV; v++) items.push({ kind: 'verse', v: v });
    return items;
  }

  // Same mapping the chapter pages use: verse times from meta.v, intro/title from meta.intro / meta.title.
  function recTimes(meta, items) {
    return (items || []).map(function (it) {
      if (it.kind === 'verse') {
        var ts = meta && meta.v && meta.v[String(it.v)];
        return (ts == null || ts === '') ? null : Number(ts);
      }
      var t = meta && meta[it.kind];
      return (t == null || t === '') ? null : Number(t);
    });
  }

  function itemIndexAtTime(times, currentTime) {
    // Verse timestamps are slightly before the audible start (about 50–70ms
    // in the recordings). A small lookahead keeps the highlight on the verse
    // that is actually being read.
    var t = Number(currentTime) + 0.08, k = -1;
    if (isNaN(t)) return -1;
    for (var i = 0; i < times.length; i++) if (times[i] != null && !isNaN(times[i]) && times[i] <= t) k = i;
    return k;
  }

  function timingsReliable(meta, startV, endV) {
    if (!meta || !meta.v) return false;
    var prev = -Infinity, have = 0, need = endV - startV + 1;
    if (need < 1) return false;
    for (var v = startV; v <= endV; v++) {
      var ts = meta.v[String(v)];
      if (ts == null || ts === '' || isNaN(Number(ts))) continue;
      ts = Number(ts);
      if (ts < prev - 0.001) return false;
      prev = ts;
      have += 1;
    }
    if (!have) return false;
    return have >= need;
  }

  function inClipWindow(currentTime, clipStart, clipEnd) {
    var t = Number(currentTime);
    if (isNaN(t)) return false;
    if (clipStart != null && clipStart !== '' && t < Number(clipStart) - 0.35) return false;
    if (clipEnd != null && clipEnd !== '' && t >= Number(clipEnd)) return false;
    return true;
  }

  // Highlight target at an audio currentTime. Returns null when the playhead is
  // outside this portion (seek not finished, leftover time from the previous
  // chapter) or when the timings are not safe to use.
  function highlightForPlayback(meta, currentTime, startV, endV, opts) {
    opts = opts || {};
    if (opts.usedFullChapter) return null;
    if (!timingsOrdered(meta, startV, endV)) return null;
    if (!inClipWindow(currentTime, opts.clipStart, opts.clipEnd)) return null;
    var items = portionItems(meta, startV, endV);
    if (meta.aligned) items = items.filter(function (it) { return it.kind !== 'verse' || meta.words[String(it.v)]; });
    var times = recTimes(meta, items);
    var k = itemIndexAtTime(times, currentTime);
    if (k < 0) return null;
    // An absent cue cannot tell us where the next verse starts. Don't keep
    // the previous mark through that gap; resume at the next known cue.
    if (k + 1 < times.length && (times[k + 1] == null || !isFinite(times[k + 1]))) return null;
    return items[k];
  }

  function verseAtTime(meta, time, startV, endV) {
    var hit = highlightForPlayback(meta, time, startV, endV, {
      clipStart: meta && meta.v ? meta.v[String(startV)] : null
    });
    return hit && hit.kind === 'verse' ? hit.v : null;
  }

  function speakingTarget(meta, time, startV, endV) {
    var clipStart = null;
    if (startV <= 1) clipStart = 0;
    else if (meta && meta.v && meta.v[String(startV)] != null) clipStart = meta.v[String(startV)];
    return highlightForPlayback(meta, time, startV, endV, { clipStart: clipStart });
  }

  function portionScripture(book, chNum, startV, endV, opts) {
    opts = opts || {};
    if (!book) return '';
    var ch = (book.chapters || []).filter(function (x) { return x.n === chNum; })[0];
    if (!ch || !Array.isArray(ch.verses)) return '';
    var verses = ch.verses.filter(function (v) { return v.v >= startV && v.v <= endV; });
    if (!verses.length) return '';
    var usedMarks = {};
    function marked(text) {
      return esc(text).replace(/\{([a-z]+)\}/g, function (_, m) {
        usedMarks[m] = true;
        return '<sup class="fn-mark">' + m + '</sup>';
      });
    }
    // With word timings, each displayed word gets its own span (same split as the aligner).
    function bodyOf(text) {
      if (!opts.words) return marked(text);
      var clean = String(text).replace(/\{[a-z]+\}/g, ''), spans = [], m;
      var re = new RegExp(WORD_TOKEN.source, 'g');
      while ((m = re.exec(clean))) spans.push([m.index, m.index + m[0].length]);
      var out = '', pos = 0, k = 0, open = false;
      String(text).split(/(\{[a-z]+\})/).forEach(function (part, pi) {
        if (pi % 2) { out += marked(part); return; }
        for (var c = 0; c < part.length; c++, pos++) {
          if (spans[k] && pos === spans[k][0]) { out += '<span class="w" data-w="' + k + '">'; open = true; }
          out += esc(part.charAt(c));
          if (open && pos === spans[k][1] - 1) { out += '</span>'; open = false; k++; }
        }
      });
      return out;
    }
    var paraStarts = (Array.isArray(ch.paras) && ch.paras.length) ? ch.paras.slice() : [ch.verses[0].v];
    var ends = paraStarts.concat([ch.verses[ch.verses.length - 1].v + 1]);
    var blocks = [];
    if (startV <= 1 && ch.heading) blocks.push('<h3 class="ch-heading">' + esc(ch.heading) + '</h3>');
    if (startV <= 1 && ch.title) blocks.push('<p class="ch-title">' + bodyOf(ch.title) + '</p>');
    for (var pi = 0; pi < paraStarts.length; pi++) {
      var fromV = paraStarts[pi];
      var toV = ends[pi + 1] - 1;
      var slice = ch.verses.filter(function (v) { return v.v >= fromV && v.v <= toV && v.v >= startV && v.v <= endV; });
      if (!slice.length) continue;
      var poem = slice.some(function (v) { return String(v.text).indexOf('\n') >= 0; });
      var sub = ch.subheads && ch.subheads[fromV] && fromV >= startV ? '<h3 class="ch-sub">' + esc(ch.subheads[fromV]) + '</h3>' : '';
      var html = slice.map(function (v) {
        var body = bodyOf(v.text);
        var isFirst = v.v === 1;
        var sup = '<sup class="vnum' + (isFirst ? ' first' : '') + '">' + v.v + '</sup>';
        if (body.indexOf('\n') >= 0) {
          var lines = body.split('\n').map(function (l, li) {
            return '<span class="pl">' + (li === 0 ? sup : '') + l.trim() + '</span>';
          }).join('');
          return '<span class="verse" id="biay-v' + v.v + '" data-v="' + v.v + '">' + lines + '</span>';
        }
        return '<span class="verse" id="biay-v' + v.v + '" data-v="' + v.v + '">' + sup + body + '</span>';
      }).join(' ');
      blocks.push(sub + '<p' + (poem ? ' class="poem"' : '') + '>' + html + '</p>');
    }
    var notes = (ch.notes || []).filter(function (n) { return usedMarks[n.m]; });
    if (notes.length) {
      blocks.push('<ol class="biay-fn">' + notes.map(function (n) {
        return '<li><span class="m">' + esc(n.m) + '</span> ' + esc(n.text) + '</li>';
      }).join('') + '</ol>');
    }
    var label = opts.label || ((book.name || '') + ' ' + chNum);
    var head = '<header class="biay-reading-head"><p class="eyebrow">' + esc(opts.kindLabel || 'Reading') + '</p><h3>' + esc(label) + '</h3>';
    if (opts.fellBack) head += '<p class="muted biay-source-note">Text and audio are from the Clay Jar Translation.</p>';
    head += '</header>';
    return head + '<div class="scripture biay-scripture-text">' + blocks.join('') + '</div>';
  }

  function textSource(site, info, seg) {
    if (info && info.source) return info.source;
    if (site === 'ctb' && seg && seg.ctbPublished) return 'ctb';
    return 'cjt';
  }

  function mergeBooks(primary, fallback) {
    if (!primary) return fallback;
    if (!fallback) return primary;
    var have = {};
    (primary.chapters || []).forEach(function (c) { have[c.n] = true; });
    var extra = (fallback.chapters || []).filter(function (c) { return !have[c.n]; });
    if (!extra.length) return primary;
    return {
      id: primary.id || fallback.id,
      name: primary.name || fallback.name,
      chapters: (primary.chapters || []).concat(extra)
    };
  }

  function bookNeedsFallback(bk, items) {
    if (!bk) return true;
    for (var i = 0; i < (items || []).length; i++) {
      var segs = expandItem(items[i], bk);
      var got = 0;
      segs.forEach(function (sg) { got += (sg.endV - sg.startV + 1); });
      var want = Number(items[i].verses) || 0;
      if (!segs.length || (want > 0 && got < want)) return true;
    }
    return false;
  }

  function readSettings(site) {
    try {
      var raw = JSON.parse(localStorage.getItem(SETTINGS_KEY[site] || 'cjt-settings') || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (e) { return {}; }
  }

  function chosenVoice(settings, recIndex) {
    var c = settings && settings.narr;
    if (c === 'device') return '';
    if (c && recIndex && recIndex.voices && recIndex.voices[c]) return c;
    if (recIndex && recIndex.voices && recIndex.voices.af_heart) return 'af_heart';
    if (recIndex && recIndex.voices && recIndex.voices.am_michael) return 'am_michael';
    return c || '';
  }

  function indexHas(recIndex, voice, bookId, ch) {
    return !!(recIndex && recIndex.voices && recIndex.voices[voice] && recIndex.voices[voice][bookId] && recIndex.voices[voice][bookId][String(ch)]);
  }

  function wantedHash(recIndex, voice, bookId, ch) {
    return indexHas(recIndex, voice, bookId, ch) ? recIndex.voices[voice][bookId][String(ch)] : '';
  }

  async function sha12(str) {
    var d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(d)).slice(0, 6).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function correctedRecordingBase(edition, voice, book, chapter, hash) {
    if (edition !== 'cjt' || voice !== 'af_heart' || book !== 'revelation') return '';
    if (chapter === 1 && hash === '83d29827b3dc') return 'audio/corrections/af-heart-revelation-1-915b14c60713';
    if (chapter === 2 && hash === '3f217acc5d83') return 'audio/corrections/af-heart-revelation-2-425d3717ed40';
    if (chapter === 3 && hash === '0c4295d0db60') return 'audio/corrections/af-heart-revelation-3-b908bfa6faac';
    return '';
  }

  function chapterHashText(ch) {
    return ch.verses.map(function (v) { return v.text; }).join('\n') + (ch.title ? '\n' + ch.title : '');
  }

  function mount() {
    var main = typeof document !== 'undefined' ? document.getElementById('biay') : null;
    if (!main) return;
    var site = main.getAttribute('data-site') || 'cjt';
    var rootPath = site === 'ctb' ? '../' : '';
    var bookCache = {};
    var recIndexes = {};
    var audioCache = {};
    var player = {
      list: [],
      i: 0,
      playing: false,
      token: 0,
      clipEnd: null,
      usedFullChapter: false,
      skipped: [],
      fallbackNotes: [],
      audio: null,
      advancing: false,
      pendingIndex: null,
      voice: '',
      meta: null,
      canHighlight: false,
      seekPending: false,
      seekIssuedAt: 0,
      seekRetries: 0,
      lastHighlightKey: '',
      times: []
    };

    var sleepUiTimer = null;
    var sleep = createSleepTimer(Date.now, function (status) {
      var statusEl = document.getElementById('biaySleepStatus');
      if (statusEl && (statusEl.textContent !== status || statusEl.hidden === !!status)) { statusEl.textContent = status; statusEl.hidden = !status; }
      var cancel = document.getElementById('biaySleepCancel');
      if (cancel) cancel.hidden = !status;
      if (!status && sleepUiTimer !== null) { clearInterval(sleepUiTimer); sleepUiTimer = null; }
    }, function () {
      pausePlay();
      var statusEl = document.getElementById('biaySleepStatus');
      if (statusEl) { statusEl.textContent = 'Sleep timer ended. Playback paused.'; statusEl.hidden = false; }
    });

    function recBase(which) { return which === 'ctb' ? CTB_REC : CJT_REC; }
    function bookUrl(which, id) {
      if (which === 'cjt' && site === 'ctb') return '../data/books/' + id + '.json';
      return 'data/books/' + id + '.json';
    }

    function loadBook(which, id) {
      var key = which + ':' + id;
      if (bookCache[key]) return bookCache[key];
      bookCache[key] = fetch(bookUrl(which, id)).then(function (r) {
        if (!r.ok) throw new Error('book');
        return r.json();
      }).catch(function () { return null; });
      return bookCache[key];
    }

    var localDrama = null;
    function loadLocalDrama() {
      if (!localDrama) localDrama = fetch(rootPath + 'audio/drama-supplement/index.json', { cache: 'no-cache' })
        .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
      return localDrama;
    }

    async function getJSON(url) {
      try { var r = await fetch(url, { cache: 'no-cache' }); return r.ok ? await r.json() : null; }
      catch (e) { return null; }
    }

    function loadIndex(which) {
      if (recIndexes[which] && recIndexes[which].then) return recIndexes[which];
      recIndexes[which] = fetch(recBase(which) + 'index.json', { cache: 'no-cache' }).then(function (r) {
        return r.ok ? r.json() : null;
      }).catch(function () { return null; });
      return recIndexes[which];
    }

    // Recordings that could serve this voice, best first: the chosen narrator, the
    // site's own dramatized supplement, then the plain narrator of the same gender.
    async function candidates(seg, which, voice) {
      var idx = await loadIndex(which), list = [];
      function remote(v) {
        var h = wantedHash(idx, v, seg.book, seg.ch);
        if (h) list.push({ voice: v, hash: h, base: recBase(which) + v + '/' + seg.book + '/' + seg.ch, key: which === 'cjt' ? v + '/' + seg.book + '/' + seg.ch : '' });
      }
      remote(voice);
      if (REC_FALLBACK[voice]) {
        if (which === 'cjt') {
          var local = await loadLocalDrama();
          var h = wantedHash(local, voice, seg.book, seg.ch);
          var path = voice + '/' + seg.book + '/' + seg.ch;
          if (h) list.push({ voice: voice, hash: h, base: rootPath + 'audio/drama-supplement/' + path, key: 'local/' + path });
        }
        remote(REC_FALLBACK[voice]);
      }
      return list;
    }

    async function clipURL(url, start, end) {
      for (var attempt = 0; attempt < 2; attempt++) {
        try {
          var res = await fetch(url);
          if (!res.ok) return null;
          var clip = clipOggOpus(new Uint8Array(await res.arrayBuffer()), start, end);
          return clip ? URL.createObjectURL(new Blob([clip], { type: 'audio/ogg' })) : null;
        } catch (e) { /* try once more */ }
      }
      return null;
    }

    async function resolveOne(seg, which, voice) {
      if (!voice || !window.crypto || !crypto.subtle) return null;
      var list = await candidates(seg, which, voice);
      if (!list.length) return null;
      var book = await loadBook(which, seg.book);
      if (!book) return null;
      var ch = (book.chapters || []).filter(function (x) { return x.n === seg.ch; })[0];
      if (!ch) return null;
      var h = await sha12(chapterHashText(ch));
      seg.emptyVerses = ch.verses.filter(function (x) { return !wordTokens(x.text).length; }).map(function (x) { return x.v; });
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.hash !== h) continue;
        var base = c.base, key = c.key, meta = null;
        var correction = correctedRecordingBase(which, c.voice, seg.book, seg.ch, h);
        if (correction) {
          var verified = await getJSON(rootPath + correction + '.json');
          if (verified && verified.h === h) {
            base = rootPath + correction;
            key = 'corrections/' + correction.split('/').pop();
            meta = verified;
          }
        }
        // A listed recording can be missing on the host; try the next candidate.
        if (!meta) meta = await getJSON(base + '.json');
        if (!meta) continue;
        var align = key ? await getJSON(rootPath + 'audio/align/' + key + '.json') : null;
        // Word timings for the current text were matched against this audio, so they
        // also vouch for a recording whose own text stamp is out of date (Jubilees 34).
        var stale = meta.h !== h;
        if (stale && !(align && align.h === h)) continue;
        var timed = alignedMeta(stale ? Object.assign({}, meta, { h: h }) : meta, align);
        if (timed) meta = timed;
        else if (stale) continue;
        var win = playbackWindow(seg, meta);
        if (!win.playable) continue;
        var url = base + '.opus', offset = 0;
        if (win.start > 0 || win.end != null) {
          url = await clipURL(url, win.start, win.end);
          if (!url) continue;
          offset = win.start;
          meta = shiftMeta(meta, win.start, win.end);
        }
        return {
          url: url,
          recording: base + '.opus',
          offset: offset,
          meta: meta,
          voice: c.voice,
          source: which,
          start: 0,
          end: null,
          timed: win.timed,
          label: seg.label
        };
      }
      return null;
    }

    async function resolveAudio(seg, settings) {
      var key = [site, seg.book, seg.ch, seg.startV, seg.endV, (settings && settings.narr) || ''].join(':');
      if (audioCache[key]) return audioCache[key];
      var p = (async function () {
        var cjtIdx = await loadIndex('cjt');
        var ctbIdx = site === 'ctb' ? await loadIndex('ctb') : null;
        var voiceCtb = chosenVoice(settings, ctbIdx);
        var voiceCjt = chosenVoice(settings, cjtIdx);
        var tryCtb = site === 'ctb' && seg.ctbPublished;
        if (tryCtb) {
          var ctb = await resolveOne(seg, 'ctb', voiceCtb || voiceCjt);
          if (ctb) return ctb;
        }
        // "Device voice" is a chapter-reader setting; this page plays recordings.
        var cjt = await resolveOne(seg, 'cjt', voiceCjt || voiceCtb || 'af_heart');
        if (cjt) {
          if (tryCtb) cjt.fellBackToCjt = true;
          return cjt;
        }
        return null;
      })();
      audioCache[key] = p;
      // Do not remember a failed lookup (for example a dropped connection).
      p.then(function (r) { if (!r) delete audioCache[key]; }, function () { delete audioCache[key]; });
      return p;
    }

    function setMediaSession(seg) {
      if (!('mediaSession' in navigator)) return;
      try {
        var ms = navigator.mediaSession;
        var title = (seg && (seg.label || (seg.bookName + ' ' + seg.ch))) || 'Bible in a Year';
        var artist = site === 'ctb' ? 'Clay Jar Treasure Bible' : 'Clay Jar Translation';
        ms.metadata = new MediaMetadata({
          title: title,
          artist: artist,
          album: 'Bible in a Year',
          artwork: [{ src: new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }]
        });
        ms.playbackState = player.playing ? 'playing' : 'paused';
        ms.setActionHandler('play', function () { resumePlay(); });
        ms.setActionHandler('pause', function () { pausePlay(); });
        ms.setActionHandler('previoustrack', function () { skip(-1); });
        ms.setActionHandler('nexttrack', function () { skip(1); });
        ms.setActionHandler('stop', function () { stopPlay(); });
      } catch (e) {}
    }

    function nowEl() { return document.getElementById('biayNow'); }
    function noteEl() { return document.getElementById('biayNote'); }
    function barEl() { return document.getElementById('biayPlayerBar'); }
    function toggleBtn() { return document.getElementById('biayToggle'); }
    function scriptureEl() { return document.getElementById('biayScripture'); }

    function setPlayerChrome(on) {
      var bar = barEl();
      if (bar) bar.hidden = !on;
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('biay-has-player', !!on);
      }
    }

    function clearSpeaking() {
      player.lastHighlightKey = '';
      var root = scriptureEl();
      if (!root) return;
      Array.prototype.forEach.call(root.querySelectorAll('.speaking, .now'), function (x) { x.classList.remove('speaking', 'now'); });
    }

    function markWord(el, target) {
      var meta = player.meta;
      if (!el || !meta || !meta.aligned) return;
      var row = meta.words[target.kind === 'title' ? 'title' : String(target.v)];
      var spans = el.querySelectorAll('.w');
      // A count mismatch means the text on screen is not what was aligned: mark the verse only.
      var k = row && spans.length === row.length ? wordAt(row, player.audio.currentTime) : -1;
      var old = el.querySelector('.w.now');
      if (old === (spans[k] || null)) return;
      if (old) old.classList.remove('now');
      if (spans[k]) spans[k].classList.add('now');
    }

    function markSpeaking() {
      var root = scriptureEl();
      if (!root) return;
      if (!player.canHighlight || player.advancing) {
        if (player.lastHighlightKey) clearSpeaking();
        return;
      }
      var seg = player.list[player.i];
      var audio = player.audio;
      if (!seg || !audio) return;
      var target = highlightForPlayback(player.meta, audio.currentTime, seg.startV, seg.endV, {
        clipStart: player.clipStart,
        clipEnd: player.clipEnd
      });
      if (!target) {
        if (player.lastHighlightKey) clearSpeaking();
        return;
      }
      var hKey = player.i + ':' + target.kind + ':' + target.v;
      var el = target.kind === 'title' ? root.querySelector('.ch-title') : document.getElementById('biay-v' + target.v);
      if (!el) return;
      if (hKey === player.lastHighlightKey && el.classList.contains('speaking')) { markWord(el, target); return; }
      clearSpeaking();
      player.lastHighlightKey = hKey;
      el.classList.add('speaking');
      markWord(el, target);
      var bar = barEl();
      var header = document.querySelector('header.bar');
      var top = ((header && header.getBoundingClientRect().bottom) || 70) + 8;
      var navBar = document.querySelector('.site-nav');
      if (navBar) top = Math.max(top, navBar.getBoundingClientRect().bottom + 8);
      var bottom = (bar && !bar.hidden ? bar.getBoundingClientRect().top : window.innerHeight) - 8;
      var r = el.getBoundingClientRect();
      if (r.top < top || r.bottom > bottom) {
        var reduce = false;
        try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
        var nav = document.querySelector('.site-nav');
        if (nav) top = Math.max(top, nav.getBoundingClientRect().bottom + 8);
        var available = Math.max(0, bottom - top);
        var desired = top + Math.max(0, (available - r.height) / 2);
        window.scrollBy({ top: r.top - desired, behavior: reduce ? 'auto' : 'smooth' });
      }
    }

    function renderPortion(seg, info, tok) {
      var pane = scriptureEl();
      if (!pane || !seg) return Promise.resolve();
      var which = textSource(site, info, seg);
      return loadBook(which, seg.book).then(function (book) {
        if (tok !== player.token) return { stale: true };
        if ((!book || !chapterVerseCount(book, seg.ch)) && which !== 'cjt') return loadBook('cjt', seg.book).then(function (fb) {
          return tok !== player.token ? { stale: true } : fb;
        });
        return book;
      }).then(function (book) {
        if (tok !== player.token || (book && book.stale)) return;
        var html = portionScripture(book, seg.ch, seg.startV, seg.endV, {
          label: seg.label,
          kindLabel: seg.kindLabel,
          fellBack: !!(info && info.fellBackToCjt),
          words: !!(info && info.meta && info.meta.aligned) && !/\.translate\.goog$/i.test(location.hostname)
        });
        pane.innerHTML = html || '<p class="muted">The text for this portion could not be loaded.</p>';
        pane.hidden = false;
        player.lastHighlightKey = '';
        markSpeaking();
      });
    }

    function updateUi() {
      var bar = barEl();
      if (bar && player.list.length === 0) bar.hidden = true;
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('biay-has-player', !!(bar && !bar.hidden));
      }
      var seg = player.list[player.i];
      var now = nowEl();
      if (now) {
        if (!seg) now.textContent = '';
        else now.textContent = (seg.kindLabel ? seg.kindLabel + ': ' : '') + seg.label + (player.playing ? '' : ' (paused)');
      }
      var tb = toggleBtn();
      if (tb) {
        tb.textContent = player.playing ? 'Pause' : 'Play';
        tb.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
      }
      var note = noteEl();
      if (note) {
        var bits = [];
        if (NARRATION_LABELS[player.voice]) bits.push('Narration: ' + NARRATION_LABELS[player.voice] + '.');
        if (player.fallbackNotes.length) bits.push(player.fallbackNotes[player.fallbackNotes.length - 1]);
        if (player.skipped.length && !player.playing && player.i >= player.list.length) bits.push('Skipped ' + player.skipped.join(', ') + ' (no recording yet).');
        note.textContent = bits.join(' ');
      }
      if (seg) setMediaSession(seg);
    }

    function stopClock() {
      if (player.clock) {
        clearInterval(player.clock);
        player.clock = null;
      }
    }

    function seekHasLanded(a) {
      var t = Number(a && a.currentTime);
      if (isNaN(t)) return false;
      if (inClipWindow(t, player.clipStart, player.clipEnd)) return true;
      if (Math.abs(t - (player.clipStart || 0)) <= 0.6) return true;
      return !a.seeking && player.clipStart > 0.15 && t >= player.clipStart - 1.2 && (player.clipEnd == null || t < player.clipEnd);
    }

    function seekLanded() {
      player.seekPending = false;
      var a = player.audio;
      if (!a) return;
      a.muted = false;
      // iPhone Safari may pause a player that is unmuted; keep it going.
      if (player.playing && a.paused && !a.ended) { var pr = a.play(); if (pr && pr.catch) pr.catch(function () { pausePlay(); }); }
    }

    function followFrames() {
      if (player.frame || typeof requestAnimationFrame !== 'function') return;
      var step = function () {
        player.frame = null;
        if (!player.playing) return;
        if (!player.advancing && !player.seekPending && player.audio) {
          if (shouldAdvanceAtTime(player.audio.currentTime, player.clipEnd, true)) advance(1, false);
          else markSpeaking();
        }
        player.frame = requestAnimationFrame(step);
      };
      player.frame = requestAnimationFrame(step);
    }

    function startClock() {
      stopClock();
      followFrames();
      player.clock = setInterval(function () {
        if (!player.playing || !player.audio || sleep.check(false)) return;
        var a = player.audio;
        if (player.seekPending) {
          if (seekHasLanded(a)) {
            seekLanded();
          } else {
            if (!player.advancing && !a.seeking && a.readyState >= 1 && player.clipStart > 0.15 &&
                player.seekRetries < 20 && (Date.now() - player.seekIssuedAt) > 700) {
              player.seekIssuedAt = Date.now();
              player.seekRetries += 1;
              try { a.currentTime = player.clipStart; } catch (e) {}
            }
            return;
          }
        }
        if (shouldAdvanceAtTime(a.currentTime, player.clipEnd, player.playing && !player.advancing)) {
          advance(1, false);
          return;
        }
        markSpeaking();
      }, 50);
    }

    function ensureAudio() {
      if (player.audio) return player.audio;
      var a = document.getElementById('biayAudio');
      if (!a) {
        a = document.createElement('audio');
        a.id = 'biayAudio';
        a.setAttribute('playsinline', '');
        a.setAttribute('preload', 'auto');
        a.hidden = true;
        var host = document.getElementById('biayPlayer') || main;
        host.appendChild(a);
      }
      a.addEventListener('ended', function () {
        // Ignore ended that fires when we swap src, or a stale ended from the
        // previous file after the token has moved on.
        if (!player.playing || player.advancing) return;
        if (String(a.getAttribute('data-play-token') || '') !== String(player.token)) return;
        advance(1, false);
      });
      a.addEventListener('timeupdate', function () {
        if (sleep.check(false) || player.advancing || !player.playing) return;
        if (player.seekPending) {
          if (seekHasLanded(a)) {
            seekLanded();
            markSpeaking();
          }
          return;
        }
        if (shouldAdvanceAtTime(a.currentTime, player.clipEnd, player.playing)) {
          advance(1, false);
          return;
        }
        markSpeaking();
      });
      a.addEventListener('error', function () {
        if (!player.playing) return;
        var seg = player.list[player.i];
        if (seg) player.skipped.push(seg.label);
        player.advancing = false;
        advance(1, false);
      });
      player.audio = a;
      return a;
    }

    async function playIndex(i, fromStart) {
      if (sleep.check(false)) return;
      var tok = ++player.token;
      player.advancing = true;
      player.pendingIndex = i;
      var settings = readSettings(site);
      var list = player.list;
      while (i >= 0 && i < list.length) {
        var seg = list[i];
        var info = null;
        if (nowEl()) nowEl().textContent = 'Loading ' + seg.label + '…';
        try { info = await resolveAudio(seg, settings); } catch (e) { info = null; }
        if (tok !== player.token || sleep.check(false)) return;
        if (info) {
          player.pendingIndex = null;
          player.i = i;
          player.voice = info.voice;
          if (info.fellBackToCjt) {
            player.fallbackNotes.push(seg.label + ' is playing from the Clay Jar Translation recording.');
          }
          var audio = ensureAudio();
          var start = fromStart === false ? (audio.currentTime || info.start || 0) : (info.start || 0);
          if (fromStart !== false) start = info.start || 0;
          player.meta = info.meta || null;
          player.clipStart = start;
          player.clipEnd = info.end;
          player.canHighlight = timingsOrdered(player.meta, seg.startV, seg.endV);
          player.times = recTimes(player.meta, portionItems(player.meta, seg.startV, seg.endV));
          player.seekPending = start > 0.15;
          player.seekIssuedAt = 0;
          player.seekRetries = 0;
          player.lastHighlightKey = '';
          var sameSrc = audio.getAttribute('data-src') === info.url;
          if (!sameSrc) {
            try { audio.pause(); } catch (e) {}
            audio.src = info.url;
            audio.setAttribute('data-src', info.url);
            // Do not call audio.load() here: on iPhone Safari it can drop the
            // start of the next file when the playlist advances.
          }
          audio.setAttribute('data-play-token', String(tok));
          audio.setAttribute('data-recording', info.recording);
          audio.setAttribute('data-offset', String(info.offset));
          audio.playbackRate = Number(settings.rate) || 1;
          // Silent until the seek lands, so earlier verses are never heard.
          audio.muted = player.seekPending;
          var applySeek = function () {
            if (tok !== player.token) return;
            // Full chapters start at 0; do not seek to verse 1 (that skips the intro).
            // Reset to 0 only when replaying the same audio element from the start.
            if (start <= 0) {
              if (sameSrc && fromStart !== false) {
                try { if ((audio.currentTime || 0) > 0.2) audio.currentTime = 0; } catch (e) {}
              }
              return;
            }
            if (audio.seeking) return;
            try {
              if (Math.abs((audio.currentTime || 0) - start) > 0.12) {
                player.seekIssuedAt = Date.now();
                audio.currentTime = start;
              }
            } catch (e) {}
          };
          var seekDone = function () {
            if (tok !== player.token) return;
            if (start <= 0.15 || seekHasLanded(audio)) {
              seekLanded();
              audio.removeEventListener('seeked', seekDone);
              markSpeaking();
            }
          };
          var releaseAdvance = function () {
            if (tok !== player.token) return;
            player.advancing = false;
          };
          if (audio.readyState >= 1) applySeek();
          else {
            audio.addEventListener('loadedmetadata', applySeek, { once: true });
            audio.addEventListener('canplay', applySeek, { once: true });
          }
          audio.addEventListener('seeked', seekDone);
          audio.addEventListener('playing', function () {
            if (tok !== player.token) return;
            releaseAdvance();
            if (player.seekPending) applySeek();
            else markSpeaking();
          }, { once: true });
          player.playing = true;
          updateUi();
          startClock();
          renderPortion(seg, info, tok).then(function () { if (tok === player.token) markSpeaking(); });
          var pr = audio.play();
          if (pr && pr.then) {
            pr.then(function () {
              if (tok !== player.token) return;
              if (player.seekPending) applySeek();
              releaseAdvance();
              startClock();
              markSpeaking();
            }).catch(function (err) {
              if (tok !== player.token) return;
              releaseAdvance();
              if (err && err.name === 'AbortError') return;
              player.playing = false;
              updateUi();
            });
          }
          prefetch(i + 1, settings);
          prefetch(i + 2, settings);
          return;
        }
        player.skipped.push(seg.label);
        i += 1;
        player.pendingIndex = i;
        fromStart = true;
      }
      player.i = Math.max(0, list.length - 1);
      player.pendingIndex = null;
      sleep.clear();
      stopClock();
      player.playing = false;
      player.advancing = false;
      try { ensureAudio().pause(); } catch (e) {}
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'none'; } catch (e) {} }
      var note = noteEl();
      var endMsg = 'End of today’s readings.';
      if (player.skipped.length) endMsg += ' Skipped ' + player.skipped.join(', ') + ' (no recording yet).';
      if (note) note.textContent = endMsg;
      var now = nowEl();
      if (now && !player.playing) now.textContent = 'End of today’s readings';
      var tb = toggleBtn();
      if (tb) { tb.textContent = 'Play'; tb.setAttribute('aria-label', 'Play'); }
      clearSpeaking();
    }

    function prefetch(i, settings) {
      var seg = player.list[i];
      if (!seg) return;
      resolveAudio(seg, settings).catch(function () {});
    }

    function advance(dir, manual) {
      if (player.advancing && !manual) return;
      var next = player.i + (dir || 1);
      // Silence anything past this portion while the next one is looked up.
      if (!manual && player.clipEnd != null && player.audio) player.audio.muted = true;
      if (!manual && sleep.check(true)) {
        try { ensureAudio().pause(); } catch (e) {}
        if (next < player.list.length) player.pendingIndex = next;
        return;
      }
      player.advancing = true;
      if (manual || next < 0 || next >= player.list.length) {
        try { ensureAudio().pause(); } catch (e) {}
      }
      if (next < 0) {
        var audio = ensureAudio();
        try { audio.currentTime = 0; } catch (e) {}
        player.i = 0;
        player.advancing = false;
        updateUi();
        return;
      }
      if (next >= player.list.length) {
        player.token += 1;
        player.pendingIndex = null;
        sleep.clear();
        player.playing = false;
        player.advancing = false;
        player.clipEnd = null;
        stopClock();
        try { ensureAudio().pause(); } catch (e) {}
        if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'none'; } catch (e) {} }
        var now = nowEl();
        if (now) now.textContent = 'End of today’s readings';
        var note = noteEl();
        if (note) note.textContent = 'End of today’s readings.';
        var tb = toggleBtn();
        if (tb) { tb.textContent = 'Play'; tb.setAttribute('aria-label', 'Play'); }
        clearSpeaking();
        return;
      }
      playIndex(next, true);
    }

    function pausePlay() {
      player.token += 1;
      player.advancing = false;
      player.playing = false;
      stopClock();
      try { ensureAudio().pause(); } catch (e) {}
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {} }
      updateUi();
    }

    function resumePlay() {
      if (!player.list.length || sleep.check(false)) return;
      if (!sleep.active()) sleep.clear();
      if (player.pendingIndex !== null) { playIndex(player.pendingIndex, true); return; }
      var audio = ensureAudio();
      audio.muted = !!player.seekPending;
      // Resuming after a portion's end (sleep timer) moves on rather than reading past it.
      if (shouldAdvanceAtTime(audio.currentTime, player.clipEnd, true)) { playIndex(Math.min(player.i + 1, player.list.length - 1), true); return; }
      if (audio.getAttribute('data-src')) {
        var tok = ++player.token;
        audio.setAttribute('data-play-token', String(tok));
        player.playing = true;
        updateUi();
        startClock();
        var pr = audio.play();
        if (pr && pr.catch) pr.catch(function () { if (tok === player.token) pausePlay(); });
        return;
      }
      playIndex(player.i, false);
    }

    function stopPlay() {
      player.token += 1;
      player.pendingIndex = null;
      sleep.clear();
      player.playing = false;
      player.advancing = false;
      player.clipEnd = null;
      player.seekPending = false;
      stopClock();
      try { ensureAudio().pause(); } catch (e) {}
      if ('mediaSession' in navigator) { try { navigator.mediaSession.playbackState = 'none'; } catch (e) {} }
      clearSpeaking();
      updateUi();
    }

    function skip(dir) {
      var audio = ensureAudio();
      if (dir < 0 && audio.currentTime > (player.clipStart || 0) + 2.5) {
        try { audio.currentTime = player.clipStart || 0; } catch (e) {}
        return;
      }
      advance(dir, true);
    }


    // iPhone only lets a tap start sound. Play a moment of silence right in the
    // tap so the clip can start once it has been prepared.
    function unlockAudio() {
      if (player.unlocked) return;
      player.unlocked = true;
      var wav = new Uint8Array(844), view = new DataView(wav.buffer);
      function text(at, t) { for (var i = 0; i < t.length; i++) wav[at + i] = t.charCodeAt(i); }
      text(0, 'RIFF'); view.setUint32(4, 836, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 8000, true);
      view.setUint16(32, 1, true); view.setUint16(34, 8, true); text(36, 'data'); view.setUint32(40, 800, true);
      wav.fill(128, 44);
      var a = ensureAudio();
      a.removeAttribute('data-src');
      a.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      var pr = a.play();
      if (pr && pr.catch) pr.catch(function () {});
    }

    function startFrom(kind) {
      unlockAudio();
      if (!sleep.active()) sleep.clear();
      var list = player.list;
      var i = 0;
      if (kind) {
        var found = -1;
        for (var k = 0; k < list.length; k++) if (list[k].kind === kind) { found = k; break; }
        if (found >= 0) i = found;
      }
      player.skipped = [];
      player.fallbackNotes = [];
      setPlayerChrome(true);
      playIndex(i, true);
    }

    function attachPlayer(playlist) {
      player.list = playlist;
      player.i = 0;
      ensureAudio();
      var playDay = document.getElementById('biayPlayDay');
      if (playDay) playDay.addEventListener('click', function () { startFrom(null); });
      var toggle = document.getElementById('biayToggle');
      if (toggle) toggle.addEventListener('click', function () { if (player.playing) pausePlay(); else resumePlay(); });
      var prev = document.getElementById('biayPrev');
      if (prev) prev.addEventListener('click', function () { skip(-1); });
      var next = document.getElementById('biayNext');
      if (next) next.addEventListener('click', function () { skip(1); });
      var stop = document.getElementById('biayStop');
      if (stop) stop.addEventListener('click', function () { stopPlay(); });
      var choice = document.getElementById('biaySleepChoice');
      var custom = document.getElementById('biaySleepCustom');
      var min = document.getElementById('biaySleepMin');
      var err = document.getElementById('biaySleepError');
      min.value = String(readSettings(site).sleepCustom || 20);
      function applySleep() {
        var ok = sleep.start(choice.value, min.value);
        err.hidden = ok;
        if (ok && sleep.active() && sleepUiTimer === null) {
          sleepUiTimer = setInterval(function () { sleep.check(false); }, 500);
        }
      }
      choice.addEventListener('change', function () {
        custom.hidden = choice.value !== 'custom';
        err.hidden = true;
        if (choice.value === 'off') sleep.clear();
      });
      document.getElementById('biaySleepStart').addEventListener('click', applySleep);
      document.getElementById('biaySleepCancel').addEventListener('click', function () {
        sleep.clear(); err.hidden = true;
      });
      min.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applySleep(); } });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) sleep.check(false); });
      Array.prototype.forEach.call(document.querySelectorAll('[data-biay-play]'), function (btn) {
        btn.addEventListener('click', function () { startFrom(btn.getAttribute('data-biay-play')); });
      });
    }

    function playerMarkup() {
      return '<div class="biay-player" id="biayPlayer">' +
        '<audio id="biayAudio" preload="auto" playsinline hidden></audio>' +
        '<button type="button" class="btn primary" id="biayPlayDay">Play today’s readings</button>' +
        '<p class="muted" id="biayPlayHint">As the recording plays, the words of that portion appear below, and the verse and word being read are marked.' +
        (site === 'cjt' ? ' Word highlighting is timed from the audio itself, not estimated.' : '') + '</p>' +
        '<p class="muted" id="biayPlayerVersion">Player ' + CACHE_VERSION + '</p>' +
        '<div class="biay-scripture" id="biayScripture" hidden></div>' +
        '<div class="biay-player-bar" id="biayPlayerBar" hidden>' +
        '<p class="player-now" id="biayNow" aria-live="polite"></p>' +
        '<div class="biay-player-btns">' +
        '<button type="button" class="btn" id="biayPrev">Previous</button>' +
        '<button type="button" class="btn primary" id="biayToggle" aria-label="Pause">Pause</button>' +
        '<button type="button" class="btn" id="biayNext">Next</button>' +
        '<button type="button" class="btn" id="biayStop">Stop</button>' +
        '</div>' +
        '<p class="muted" id="biayNote"></p>' +
        '<details class="pl-sleep"><summary>Sleep timer &amp; audio info</summary>' +
        '<p class="muted">Recorded readings follow your chapter reader’s narration setting when available.</p>' +
        '<label for="biaySleepChoice">Stop after</label> <select id="biaySleepChoice">' +
        '<option value="off">Off</option>' +
        SLEEP_PRESETS.map(function (m) { return '<option value="' + m + '">' + m + ' minutes</option>'; }).join('') +
        '<option value="portion">End of current portion</option><option value="custom">Custom…</option></select>' +
        '<div id="biaySleepCustom" hidden><label for="biaySleepMin">Minutes (1 to 600)</label> ' +
        '<input type="number" id="biaySleepMin" inputmode="numeric" min="1" max="600" step="1" enterkeyhint="done"></div>' +
        '<p id="biaySleepError" class="muted" role="alert" hidden>Enter a whole number from 1 to 600 minutes.</p>' +
        '<button type="button" class="btn" id="biaySleepStart">Set timer</button> ' +
        '<button type="button" class="btn" id="biaySleepCancel" hidden>Cancel timer</button></details>' +
        '<p id="biaySleepStatus" class="muted" hidden></p>' +
        '</div></div>';
    }

    Promise.all([
      fetch('data/bible-in-a-year.json').then(function (r) { if (!r.ok) throw new Error('plan'); return r.json(); }),
      fetch('data/books.json').then(function (r) { if (!r.ok) throw new Error('books'); return r.json(); })
    ]).then(function (res) {
      var plan = res[0], cat = res[1];
      var done = {};
      var needed = {};
      cat.books.forEach(function (b) { done[b.id] = {}; (b.translated || []).forEach(function (c) { done[b.id][c] = true; }); });
      var byKey = {};
      plan.days.forEach(function (d) { byKey[d.date] = d; });
      function link(p) {
        var path = '#/read/' + encodeURIComponent(p.book) + '/' + p.ch + (p.v > 1 ? '/' + p.v : '');
        if (site === 'ctb' && !(done[p.book] && done[p.book][p.ch])) {
          return '<a href="../' + path + '" title="Not yet in the Clay Jar Treasure Bible; opens the Clay Jar Translation">' + esc(p.label) + '</a> <small class="muted">(Clay Jar Translation)</small>';
        }
        return '<a href="./' + path + '">' + esc(p.label) + '</a>';
      }
      function portion(day, k) { return day[k].map(link).join('; '); }
      var now = nyToday();
      var q = new URLSearchParams(location.search).get('d');
      var key = /^\d\d-\d\d$/.test(q || '') ? q : now.key;
      var real = key === '02-29' ? '02-28' : key;
      var day = byKey[real];
      if (!day) { key = now.key; real = key === '02-29' ? '02-28' : key; day = byKey[real]; }
      var idx = plan.days.indexOf(day);
      var prev = plan.days[(idx + 364) % 365].date, next = plan.days[(idx + 1) % 365].date;
      var isToday = key === now.key;
      KINDS.forEach(function (k) {
        (day[k[0]] || []).forEach(function (p) {
          if (!needed[p.book]) needed[p.book] = [];
          needed[p.book].push(p);
        });
      });
      var loads = Object.keys(needed).map(function (id) {
        var items = needed[id];
        var hasCtb = site === 'ctb' && done[id] && Object.keys(done[id]).length > 0;
        if (!hasCtb) {
          return loadBook('cjt', id).then(function (bk) { return [id, bk]; });
        }
        return loadBook('ctb', id).then(function (ctbBk) {
          if (!bookNeedsFallback(ctbBk, items)) return [id, ctbBk];
          return loadBook('cjt', id).then(function (cjtBk) {
            return [id, mergeBooks(ctbBk, cjtBk)];
          });
        });
      });
      return Promise.all(loads).then(function (pairs) {
        var booksById = {};
        pairs.forEach(function (pair) { if (pair[1]) booksById[pair[0]] = pair[1]; });
        var html = '<section class="card biay-today" aria-labelledby="biayDay">' +
          '<p class="eyebrow">' + (isToday ? 'Today' : 'Day ' + (idx + 1) + ' of 365') + '</p>' +
          '<h2 id="biayDay">' + esc(niceDate(key, now.year)) + '</h2>' +
          (key === '02-29' ? '<p class="muted">Leap day: read the February 28 portion again, or catch up on a day you missed.</p>' : '') +
          '<ul class="biay-portions">' + portionGroups(day, cat).map(function (g) {
            return '<li><strong>' + esc(g.kindLabel) + ':</strong> ' + g.items.map(link).join('; ') +
              ' <button type="button" class="btn biay-play-part" data-biay-play="' + g.kind + '">Play from here</button></li>';
          }).join('') + '</ul>' +
          playerMarkup() +
          '<p class="biay-nav"><a class="btn" href="?d=' + prev + '">← ' + esc(shortDate(prev)) + '</a> ' +
          (isToday ? '' : '<a class="btn" href="bible-in-a-year.html">Today</a> ') +
          '<a class="btn" href="?d=' + next + '">' + esc(shortDate(next)) + ' →</a></p></section>';
        html += '<h2 id="biayYear">The whole year</h2><p class="muted">Each day has a reading from the Old Testament, the Psalms, Proverbs, the New Testament, and the extra books in this edition (the Apocrypha and the Pseudepigrapha). Each of those sections is spread evenly over the year and finishes on December 31. Long chapters are split by verse when that keeps the days even. Labels follow this Bible’s book groups, so a book such as 4 Maccabees or Jubilees is not called Old or New Testament. Tap a reading to open it.</p>';
        for (var m = 0; m < 12; m++) {
          var mm = String(m + 1).padStart(2, '0');
          var rows = plan.days.filter(function (d) { return d.date.slice(0, 2) === mm; });
          html += '<details class="biay-month"' + (mm === real.slice(0, 2) ? ' open' : '') + '><summary>' + MONTHS[m] + '</summary><ol class="biay-list">' +
            rows.map(function (d) {
              return '<li id="d' + d.date + '"' + (d.date === real ? ' class="biay-current" aria-current="date"' : '') + '><a class="biay-date" href="?d=' + d.date + '">' + esc(shortDate(d.date)) + '</a> ' +
                KINDS.map(function (k) { return portion(d, k[0]); }).join(' · ') + '</li>';
            }).join('') + (mm === '02' ? '<li><span class="biay-date">Feb 29</span> <span class="muted">Leap day: repeat February 28 or catch up.</span></li>' : '') + '</ol></details>';
        }
        main.innerHTML = html;
        main.removeAttribute('aria-busy');
        var playlist = dayPlaylist(day, booksById, cat);
        playlist.forEach(function (s) {
          s.ctbPublished = !!(done[s.book] && done[s.book][s.ch]);
        });
        attachPlayer(playlist);
        // Warm the first few audio lookups so a tap can start promptly.
        var settings = readSettings(site);
        playlist.slice(0, 3).forEach(function (s) { resolveAudio(s, settings).catch(function () {}); });
      });
    }).catch(function () {
      main.removeAttribute('aria-busy');
      main.innerHTML = '<p class="muted">The reading plan could not be loaded. If you are offline, open this page once while online so it can be saved.</p>';
    });
    if (site === 'cjt' && navigator.serviceWorker) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () {});
      });
    }
  }

  return {
    KINDS: KINDS,
    esc: esc,
    nyToday: nyToday,
    niceDate: niceDate,
    shortDate: shortDate,
    chapterVerseCount: chapterVerseCount,
    expandItem: expandItem,
    kindLabelFor: kindLabelFor,
    portionGroups: portionGroups,
    dayPlaylist: dayPlaylist,
    clipTimes: clipTimes,
    clipDuration: clipDuration,
    playbackWindow: playbackWindow,
    wordTokens: wordTokens,
    clipOggOpus: clipOggOpus,
    shiftMeta: shiftMeta,
    alignedMeta: alignedMeta,
    wordAt: wordAt,
    shouldAdvanceAtTime: shouldAdvanceAtTime,
    CACHE_VERSION: CACHE_VERSION,
    portionItems: portionItems,
    recTimes: recTimes,
    itemIndexAtTime: itemIndexAtTime,
    timingsReliable: timingsReliable,
    inClipWindow: inClipWindow,
    highlightForPlayback: highlightForPlayback,
    portionScripture: portionScripture,
    verseAtTime: verseAtTime,
    speakingTarget: speakingTarget,
    textSource: textSource,
    mergeBooks: mergeBooks,
    bookNeedsFallback: bookNeedsFallback,
    chosenVoice: chosenVoice,
    correctedRecordingBase: correctedRecordingBase,
    createSleepTimer: createSleepTimer,
    mount: mount
  };
});
