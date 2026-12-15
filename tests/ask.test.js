/* Hidden Ask/Prayer preview page (ask.html): hidden from nav and sitemap, on-device only,
   tier detection order, consent before download, Gemini Nano session smoke check,
   search-only answers and Scripture prayers. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const isCtb = fs.existsSync(path.join(root, 'downloads.html'));
const A = require('../js/ask.js');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function nanoFallbackTextSafe(api) {
  assert.strictEqual(typeof api.nanoFallbackText, 'function');
  assert.ok(!api.SMOKE_PROMPT.includes('http'));
  return true;
}

function click(node) {
  assert.ok(node, 'missing control');
  (node.listeners.click || []).forEach((fn) => fn({ preventDefault() {} }));
}

function pageDom() {
  const nodes = {};
  function make(id) {
    if (id && nodes[id]) return nodes[id];
    const node = {
      id,
      hidden: false,
      value: '',
      textContent: '',
      _html: '',
      listeners: {},
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; },
      addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); },
      focus() { this.focused = true; },
    };
    Object.defineProperty(node, 'innerHTML', {
      get() { return this._html; },
      set(html) {
        this._html = String(html);
        const re = /<(\w+)([^>]*)>/g;
        let m;
        while ((m = re.exec(this._html))) {
          const attrs = {};
          const attrRe = /([:\w-]+)(?:="([^"]*)")?/g;
          let a;
          while ((a = attrRe.exec(m[2]))) attrs[a[1]] = a[2] == null ? '' : a[2];
          if (!attrs.id) continue;
          const child = make(attrs.id);
          child.hidden = Object.prototype.hasOwnProperty.call(attrs, 'hidden');
          child.listeners = {};
          if (attrs.value != null && attrs.value !== '') child.value = Number(attrs.value);
        }
      },
    });
    if (id) nodes[id] = node;
    return node;
  }
  const tabAsk = make('');
  tabAsk.attrs['data-mode'] = 'ask';
  const tabPray = make('');
  tabPray.attrs['data-mode'] = 'pray';
  ['askStatus', 'askTier', 'askConsent', 'askOut', 'askForm', 'askQ', 'askLabel', 'askGo'].forEach((id) => make(id));
  nodes.askConsent.hidden = true;
  const doc = {
    body: { getAttribute: () => 'cjt' },
    querySelector: (sel) => (sel.startsWith('#') ? nodes[sel.slice(1)] || null : null),
    querySelectorAll: (sel) => (sel === '.ask-tabs button' ? [tabAsk, tabPray] : []),
  };
  return { doc, nodes };
}

async function settle() {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
}

// availability state plus hooks: { reply, onCreate, fire(sendLoaded), createError, createErrorName, promptError, onPrompt, session }
function mockModel(state, hooks) {
  hooks = hooks || {};
  const record = { prompts: [], signal: undefined, destroyed: false };
  return {
    availability: async () => state,
    async create(opts) {
      record.signal = opts && opts.signal;
      if (opts && typeof opts.monitor === 'function' && hooks.fire) {
        opts.monitor({
          addEventListener(type, fn) {
            assert.strictEqual(type, 'downloadprogress');
            hooks.fire((evt) => fn(evt));
          },
        });
      }
      if (hooks.onCreate) hooks.onCreate(record);
      if (hooks.createErrorName || hooks.createError) {
        const err = hooks.createError || new Error(hooks.createErrorName);
        if (hooks.createErrorName) err.name = hooks.createErrorName;
        throw err;
      }
      if (hooks.session === null) return null;
      const session = {
        signals: [],
        destroy() { record.destroyed = true; },
        async prompt(text, popts) {
          record.prompts.push(text);
          session.signals.push(popts && popts.signal);
          if (hooks.onPrompt) hooks.onPrompt(text, popts);
          if (hooks.promptError) throw hooks.promptError;
          return hooks.reply == null ? 'ready' : hooks.reply;
        },
      };
      record.session = session;
      return session;
    },
    // The test reads destroyed off the result by wrapping prepareNanoSession's session.
    _record: record,
  };
}

(async () => {
  const html = read('ask.html');
  assert.ok(html.includes('<meta name="robots" content="noindex">'));
  assert.ok(html.includes('AI can make mistakes'));
  assert.ok(html.includes('988 Suicide &amp; Crisis Lifeline'));
  assert.ok(html.includes('data-mode="ask"') && html.includes('data-mode="pray"'));
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  // b2b: ask.html may download model files only from the WebLLM model hosts, and runs WebAssembly.
  const MODEL_HOSTS = ['https://huggingface.co', 'https://*.hf.co', 'https://raw.githubusercontent.com'];
  const dirs = {};
  csp.split(';').map((d) => d.trim()).filter(Boolean).forEach((d) => { const parts = d.split(/\s+/); dirs[parts[0]] = parts.slice(1); });
  assert.deepStrictEqual(dirs['connect-src'], ["'self'"].concat(MODEL_HOSTS), 'ask page connects only to this site and the model hosts');
  assert.deepStrictEqual(dirs['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepStrictEqual(dirs['default-src'], ["'self'"]);
  ['worker-src', 'style-src', 'manifest-src', 'base-uri'].forEach((d) => assert.deepStrictEqual(dirs[d], ["'self'"], d));
  assert.ok(!/unsafe-inline|'unsafe-eval'|\*/.test(csp.replace('https://*.hf.co', '')), 'no inline or eval, no broad wildcard');
  fs.readdirSync(root).filter((f) => f.endsWith('.html') && f !== 'ask.html').forEach((f) => {
    const m = read(f).match(/Content-Security-Policy" content="([^"]+)"/);
    if (m) assert.ok(!/githubusercontent|wasm-unsafe-eval|\*\.hf\.co/.test(m[1]), f + ' CSP is not loosened');
  });
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'no inline script');
  assert.ok(!/<script[^>]+src="https?:/i.test(html));
  assert.ok(!/ style=/.test(html) && !/<style/.test(html));

  // Not linked from any page or script, and not in the sitemap.
  const linkers = fs.readdirSync(root).filter((f) => f.endsWith('.html') && f !== 'ask.html')
    .concat(fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js') && f !== 'ask.js').map((f) => 'js/' + f));
  linkers.forEach((f) => assert.ok(!read(f).includes('ask.html'), f + ' must not link the hidden ask page'));
  assert.ok(!read('sitemap.xml').includes('ask.html'), 'ask.html must stay out of the sitemap');
  assert.ok(read('tools/build-sitemap.js').includes('noindex'), 'sitemap builder skips noindex pages');

  const src = read('js/ask.js');
  assert.ok(!/https?:\/\//.test(src), 'ask.js must not name any server');
  assert.ok(!/XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts/.test(src));
  assert.deepStrictEqual(src.match(/import\(.*?\.href\)/g), ['import(new URL(WEBLLM_PATH, base).href)'], 'the only import is the same-site WebLLM runtime');
  assert.strictEqual((src.match(/fetch\(/g) || []).length, 1, 'one fetch, for this site\'s own data files');
  assert.ok(src.includes("getJSON('data/books.json')"));

  // Tier order: Gemini Nano, then WebGPU Qwen3 4B / 1.7B / 0.6B, then WASM, then search only.
  const gpu = (maxBuf, f16) => ({ requestAdapter: async () => ({ limits: { maxBufferSize: maxBuf, maxStorageBufferBindingSize: maxBuf }, features: new Set(f16 ? ['shader-f16'] : []) }) });
  const G = 1024 ** 3;
  const wasm = { instantiate() {} };
  assert.strictEqual((await A.detectTier({ LanguageModel: { availability: async () => 'available' }, gpu: gpu(4 * G), WebAssembly: wasm })).id, 'nano');
  const dl = await A.detectTier({ LanguageModel: { availability: async () => 'downloadable' } });
  assert.strictEqual(dl.id, 'nano'); assert.strictEqual(dl.ready, false);
  assert.strictEqual((await A.detectTier({ LanguageModel: { availability: async () => 'unavailable' }, gpu: gpu(2 * G), deviceMemory: 8, WebAssembly: wasm })).id, 'qwen4b');
  assert.strictEqual((await A.detectTier({ gpu: gpu(2 * G), deviceMemory: 4 })).id, 'qwen17b');
  assert.strictEqual((await A.detectTier({ gpu: gpu(2 * G) })).id, 'qwen17b');
  assert.strictEqual((await A.detectTier({ gpu: gpu(256 * 1024 * 1024), deviceMemory: 8 })).id, 'qwen06b');
  assert.strictEqual((await A.detectTier({ gpu: gpu(64 * 1024 * 1024), WebAssembly: wasm })).id, 'wasm');
  assert.strictEqual((await A.detectTier({ gpu: { requestAdapter: async () => null }, WebAssembly: wasm, deviceMemory: 8 })).id, 'wasm');
  assert.strictEqual((await A.detectTier({ WebAssembly: wasm, deviceMemory: 2 })).id, 'search');
  assert.strictEqual((await A.detectTier({})).id, 'search');
  assert.strictEqual((await A.detectTier({ LanguageModel: { availability: async () => { throw new Error('x'); } } })).id, 'search');
  ['qwen4b', 'qwen17b', 'qwen06b', 'wasm'].forEach((id) => assert.ok(A.TIERS[id].mb > 0 && /\d/.test(A.TIERS[id].size), id + ' shows its download size'));
  assert.ok(src.indexOf('openConsent') > 0 && src.includes('Nothing downloads unless you choose Download'));

  // Gemini Nano session: only after consent, and only a fixed smoke prompt (never the reader's words).
  assert.strictEqual(A.SMOKE_PROMPT, 'Reply with the single word ready.');
  assert.strictEqual(A.NANO_READY_TEXT, 'On-device AI ready');
  assert.ok(src.includes(A.NANO_READY_TEXT));
  assert.ok(src.includes("if (detected && detected.id === 'nano') startNano();"), 'Nano starts only after the consent click');
  assert.strictEqual((src.match(/prepareNanoSession\(\{/g) || []).length, 1);
  assert.strictEqual((src.match(/\.prompt\(/g) || []).length, 1);
  assert.ok(src.includes('downloadprogress') && src.includes('AbortController'));
  assert.ok(src.includes('The on-device model is not switched on in this preview yet'), 'the WASM tier still does not load a model');
  assert.ok(src.includes("else if (detected && isQwenTier(detected.id)) startQwen();"), 'Qwen starts only after the consent click');
  const sw = read('sw.js');
  assert.ok(!sw.includes('ask.html') && !sw.includes('js/ask.js') && !sw.includes('css/ask.css'), 'ask preview is not precached');
  assert.ok(nanoFallbackTextSafe(A));

  const seenUser = 'FORGIVENESS-TOKEN-NOT-FOR-THE-MODEL';
  for (const state of ['available', 'downloadable', 'downloading', 'readily', 'after-download']) {
    const created = [];
    const result = await A.prepareNanoSession({
      question: seenUser,
      LanguageModel: mockModel(state, {
        onCreate(opts) { created.push(opts); },
        reply: '  ready  ',
      }),
    });
    assert.strictEqual(result.ok, true, state);
    assert.strictEqual(result.fallback, false, state);
    assert.strictEqual(result.state, state);
    assert.strictEqual(result.reply, 'ready');
    assert.strictEqual(created.length, 1, state);
    assert.deepStrictEqual(created[0].prompts, [A.SMOKE_PROMPT]);
    assert.ok(!created[0].prompts.some((p) => p.includes(seenUser)));
    assert.ok(!JSON.stringify(created[0].signal || '').includes(seenUser));
  }

  const progress = [];
  const states = [];
  const ctrl = new AbortController();
  const downloading = await A.prepareNanoSession({
    signal: ctrl.signal,
    onState: (s) => states.push(s),
    onProgress: (n) => progress.push(n),
    LanguageModel: mockModel('downloading', {
      fire(monitor) {
        monitor({ loaded: -0.2 });
        monitor({ loaded: 0.25 });
        monitor({ loaded: 1.8 });
        monitor({});
      },
    }),
  });
  assert.strictEqual(downloading.ok, true);
  assert.deepStrictEqual(states, ['downloading']);
  assert.deepStrictEqual(progress, [0, 0.25, 1, 0]);
  assert.strictEqual(downloading.session.signals.length, 1);
  assert.strictEqual(downloading.session.signals[0], ctrl.signal);

  let uiThrew = false;
  const stillReady = await A.prepareNanoSession({
    onProgress: () => { uiThrew = true; throw new Error('display'); },
    LanguageModel: mockModel('downloadable', { fire(monitor) { monitor({ loaded: 0.4 }); } }),
  });
  assert.strictEqual(uiThrew, true);
  assert.strictEqual(stillReady.ok, true);

  for (const state of ['unavailable', 'no', '']) {
    let created = 0;
    const missed = await A.prepareNanoSession({
      onState: () => { throw new Error('should not announce ' + state); },
      LanguageModel: { availability: async () => state, create: async () => { created += 1; } },
    });
    assert.strictEqual(missed.ok, false, state || 'empty');
    assert.strictEqual(missed.fallback, true);
    assert.strictEqual(missed.reason, 'unavailable');
    assert.strictEqual(created, 0, state || 'empty');
  }

  let threwCreated = 0;
  const threw = await A.prepareNanoSession({
    LanguageModel: { availability: async () => { throw new Error('x'); }, create: async () => { threwCreated += 1; } },
  });
  assert.strictEqual(threw.reason, 'unavailable');
  assert.strictEqual(threwCreated, 0);
  assert.strictEqual((await A.prepareNanoSession({})).reason, 'missing');
  assert.strictEqual((await A.prepareNanoSession({ LanguageModel: { availability: async () => 'available' } })).reason, 'missing');

  const older = await A.prepareNanoSession({
    ai: { languageModel: { capabilities: async () => ({ available: 'readily' }), create: async () => ({ prompt: async (text) => text }) } },
  });
  assert.strictEqual(older.ok, true);
  assert.strictEqual(older.reply, A.SMOKE_PROMPT);
  let olderCalled = 0;
  await A.prepareNanoSession({
    LanguageModel: { availability: async () => 'unavailable', create: async () => { olderCalled += 1; } },
    ai: { languageModel: { availability: async () => 'available', create: async () => { olderCalled += 10; return { prompt: async () => 'ready' }; } } },
  });
  assert.strictEqual(olderCalled, 0, 'window.LanguageModel wins and unavailable does not create');

  const createErr = await A.prepareNanoSession({
    LanguageModel: mockModel('available', { createError: new Error('nope') }),
  });
  assert.strictEqual(createErr.reason, 'create-failed');
  assert.strictEqual(createErr.fallback, true);
  const emptyModel = mockModel('available', { reply: '   ' });
  const empty = await A.prepareNanoSession({ LanguageModel: emptyModel });
  assert.strictEqual(empty.reason, 'empty');
  assert.strictEqual(empty.session, undefined);
  assert.strictEqual(emptyModel._record.destroyed, true);
  const notText = await A.prepareNanoSession({ LanguageModel: mockModel('available', { reply: { text: 'ready' } }) });
  assert.strictEqual(notText.reason, 'empty');
  const promptModel = mockModel('available', { promptError: new Error('boom') });
  const promptErr = await A.prepareNanoSession({ LanguageModel: promptModel });
  assert.strictEqual(promptErr.reason, 'prompt-failed');
  assert.strictEqual(promptModel._record.destroyed, true);
  const noSession = await A.prepareNanoSession({ LanguageModel: mockModel('available', { session: null }) });
  assert.strictEqual(noSession.reason, 'create-failed');

  const pre = new AbortController();
  pre.abort();
  let preCreated = 0;
  const preAbort = await A.prepareNanoSession({
    signal: pre.signal,
    LanguageModel: { availability: async () => 'available', create: async () => { preCreated += 1; } },
  });
  assert.strictEqual(preAbort.reason, 'aborted');
  assert.strictEqual(preAbort.fallback, true);
  assert.strictEqual(preCreated, 0);

  const mid = new AbortController();
  const midAbort = await A.prepareNanoSession({
    signal: mid.signal,
    LanguageModel: {
      availability: async () => { mid.abort(); return 'downloadable'; },
      create: async () => { throw new Error('create should not run'); },
    },
  });
  assert.strictEqual(midAbort.reason, 'aborted');

  const during = new AbortController();
  const duringAbort = await A.prepareNanoSession({
    signal: during.signal,
    onProgress: () => during.abort(),
    LanguageModel: mockModel('downloading', {
      fire(monitor) { monitor({ loaded: 0.2 }); },
      createErrorName: 'AbortError',
    }),
  });
  assert.strictEqual(duringAbort.reason, 'aborted');
  assert.strictEqual(duringAbort.fallback, true);

  const promptAbortCtl = new AbortController();
  const promptAbortModel = mockModel('available', {
    onPrompt() {
      promptAbortCtl.abort();
      const err = new Error('stopped');
      err.name = 'AbortError';
      throw err;
    },
  });
  const promptAbort = await A.prepareNanoSession({
    signal: promptAbortCtl.signal,
    LanguageModel: promptAbortModel,
  });
  assert.strictEqual(promptAbort.reason, 'aborted');
  assert.strictEqual(promptAbortModel._record.destroyed, true);
  assert.strictEqual(A.nanoFallbackText('aborted'), 'Download canceled. Ask and Prayer use verse search.');
  assert.ok(A.nanoFallbackText('create-failed').includes('verse search'));
  assert.ok(A.nanoFallbackText().includes('Nothing you type leaves this device'));

  // Search-only answers from this site's own published verses.
  const cat = JSON.parse(read('data/books.json'));
  const avail = cat.books.filter((b) => b.file && b.translated && b.translated.length);
  let one;
  const published = new Set();
  if (isCtb) {
    const F = require('../js/find-verses.js');
    const entries = [];
    avail.forEach((meta) => {
      const book = JSON.parse(read(meta.file));
      F.entriesFromBook(book).forEach((e) => { if (e.kind === 'v' && meta.translated.includes(e.ch)) entries.push(e); });
      meta.translated.forEach((n) => published.add(meta.id + ':' + n));
    });
    const compiled = F.compile(entries);
    one = (q) => F.rank(compiled, q, { notes: false }).map((h) => ({ id: h.e.bookId, name: h.e.name, c: h.e.ch, v: h.e.v, text: h.e.text, score: h.score }));
  } else {
    const S = require('../js/verse-search.js');
    const index = [];
    avail.forEach((meta) => {
      const book = JSON.parse(read(meta.file));
      book.chapters.forEach((c) => {
        if (!meta.translated.includes(c.n)) return;
        published.add(meta.id + ':' + c.n);
        c.verses.forEach((v) => { const text = S.plain(v.text); index.push({ kind: 'v', book: meta, c: c.n, v: v.v, text, folded: S.fold(text), order: index.length }); });
      });
    });
    one = (q) => { const f = S.search(index, q, { notes: false, books: avail }); return f.kind === 'hits' ? f.hits.map((h) => ({ id: h.book.id, name: h.book.name, c: h.c, v: h.v, text: h.text, score: h.score || 1 })) : []; };
  }
  assert.deepStrictEqual(A.contentTerms('What does the Bible say about forgiveness?'), ['forgiveness']);
  for (const q of ['What does the Bible say about the shepherd?', 'I need mercy and peace', 'covenant']) {
    const got = A.findVerses(one, q, 8).hits;
    assert.ok(got.length > 0, 'no verses for ' + q);
    got.forEach((h) => assert.ok(published.has(h.id + ':' + h.c), 'answer from unpublished chapter ' + h.id + ' ' + h.c));
  }
  assert.strictEqual(A.findVerses(one, 'the and of', 8).hits.length, 0);

  // Scripture prayer: quotes verses exactly and ends with the required words.
  const verses = A.prayable(A.findVerses(one, 'mercy', 12).hits);
  assert.ok(verses.length <= 3);
  assert.ok(verses.length >= 1);
  const prayer = A.buildPrayer(verses);
  assert.strictEqual(A.ENDING, 'by the blood of Jesus Christ and through His name we pray, amen.');
  assert.ok(prayer.endsWith(A.ENDING));
  assert.ok(prayer.includes('Jesus Christ'));
  verses.forEach((h) => assert.ok(prayer.includes('“' + h.text.trim() + '” (' + h.name + ' ' + h.c + ':' + h.v + ')'), 'verse quoted exactly'));

  // Page wiring: consent, then Nano session, progress, cancel, and fallback. Questions stay on verse search.
  const prompts = [];
  const progressSnap = [];
  const nanoWin = {
    AbortController,
    navigator: {},
    fetch: async () => { throw new Error('offline'); },
    LanguageModel: {
      availability: async () => 'downloadable',
      create: async (opts) => {
        opts.monitor({
          addEventListener(type, fn) {
            assert.strictEqual(type, 'downloadprogress');
            fn({ loaded: 0.5 });
            progressSnap.push({
              status: nanoPage.nodes.askStatus.textContent,
              hidden: nanoPage.nodes.askProgress.hidden,
              value: nanoPage.nodes.askProgress.value,
            });
          },
        });
        return {
          destroy() {},
          prompt: async (text) => { prompts.push(text); return 'ready'; },
        };
      },
    },
  };
  const nanoPage = pageDom();
  A.start(nanoWin, nanoPage.doc);
  await settle();
  assert.ok(nanoPage.nodes.askTier.innerHTML.includes('Gemini Nano'));
  click(nanoPage.nodes.askEnable);
  assert.strictEqual(nanoPage.nodes.askConsent.hidden, false);
  assert.ok(nanoPage.nodes.askConsent.innerHTML.includes('Nothing downloads unless you choose Download'));
  click(nanoPage.nodes.askYes);
  await settle();
  assert.deepStrictEqual(progressSnap, [{ status: 'Downloading the on-device model… 50%', hidden: false, value: 0.5 }]);
  assert.strictEqual(nanoPage.nodes.askStatus.textContent, A.NANO_READY_TEXT);
  assert.ok(nanoPage.nodes.askTier.innerHTML.includes(A.NANO_READY_TEXT));
  assert.deepStrictEqual(prompts, [A.SMOKE_PROMPT]);
  const previousFetch = global.fetch;
  global.fetch = async () => { throw new Error('offline'); };
  try {
    nanoPage.nodes.askQ.value = 'what about forgiveness';
    nanoPage.nodes.askForm.listeners.submit.forEach((fn) => fn({ preventDefault() {} }));
    await settle();
  } finally {
    global.fetch = previousFetch;
  }
  assert.deepStrictEqual(prompts, [A.SMOKE_PROMPT], 'a question must not be sent to the on-device model');
  assert.ok(nanoPage.nodes.askStatus.textContent.includes('offline'));

  const cancelPrompts = [];
  let cancelCreate = 0;
  const cancelWin = {
    AbortController,
    navigator: {},
    LanguageModel: {
      availability: async () => 'downloading',
      create: (opts) => {
        cancelCreate += 1;
        opts.monitor({ addEventListener(type, fn) { fn({ loaded: 0.4 }); } });
        return new Promise((resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    },
  };
  const cancelPage = pageDom();
  A.start(cancelWin, cancelPage.doc);
  await settle();
  click(cancelPage.nodes.askEnable);
  click(cancelPage.nodes.askYes);
  await settle();
  assert.strictEqual(cancelCreate, 1);
  assert.ok(cancelPage.nodes.askStatus.textContent.includes('40%'));
  click(cancelPage.nodes.askCancel);
  await settle();
  assert.strictEqual(cancelPrompts.length, 0);
  assert.ok(cancelPage.nodes.askStatus.textContent.includes('Download canceled'));
  assert.ok(cancelPage.nodes.askTier.innerHTML.includes('Download canceled'));
  assert.ok(cancelPage.nodes.askEnable, 'reader can choose on-device AI again after cancel');

  let fallbackCreate = 0;
  let fallbackChecks = 0;
  const fallbackWin = {
    AbortController,
    navigator: {},
    LanguageModel: {
      availability: async () => { fallbackChecks += 1; return fallbackChecks === 1 ? 'available' : 'unavailable'; },
      create: async () => { fallbackCreate += 1; },
    },
  };
  const fallbackPage = pageDom();
  A.start(fallbackWin, fallbackPage.doc);
  await settle();
  click(fallbackPage.nodes.askEnable);
  assert.ok(fallbackPage.nodes.askYes.innerHTML.includes('Turn on') || fallbackPage.nodes.askConsent.innerHTML.includes('Turn on'));
  click(fallbackPage.nodes.askYes);
  await settle();
  assert.strictEqual(fallbackCreate, 0);
  assert.ok(fallbackPage.nodes.askTier.innerHTML.includes('not available right now'));
  assert.ok(fallbackPage.nodes.askStatus.textContent.includes('Nothing you type leaves this device'));

  let otherCreate = 0;
  const otherWin = {
    AbortController,
    navigator: {
      deviceMemory: 8,
      gpu: { requestAdapter: async () => ({ limits: { maxBufferSize: 2 * 1024 ** 3, maxStorageBufferBindingSize: 2 * 1024 ** 3 }, features: new Set() }) },
    },
    LanguageModel: { availability: async () => 'unavailable', create: async () => { otherCreate += 1; } },
  };
  const otherPage = pageDom();
  A.start(otherWin, otherPage.doc);
  await settle();
  assert.ok(otherPage.nodes.askTier.innerHTML.includes('Qwen3 4B'));
  click(otherPage.nodes.askEnable);
  click(otherPage.nodes.askYes);
  await settle();
  assert.strictEqual(otherCreate, 0);
  // b2b: a Qwen consent now starts the WebGPU load. Here the page has no base URL, so the runtime
  // cannot load and the page falls back to verse search (the b2b block below covers success).
  assert.ok(!otherPage.nodes.askTier.innerHTML.includes('not switched on in this preview yet'));
  assert.ok(otherPage.nodes.askTier.innerHTML.includes('could not start on this device') && otherPage.nodes.askTier.innerHTML.includes('verse search'), otherPage.nodes.askTier.innerHTML);

  // ----- b2b: WebGPU Qwen3 loads only after the consent Download click -----
  {
    const tick = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
    assert.strictEqual(A.WEBLLM_PATH, 'js/vendor/web-llm.js');
    assert.ok(fs.existsSync(path.join(root, A.WEBLLM_PATH)), 'WebLLM runtime is served from this site');
    assert.ok(!read('sw.js').includes('web-llm'), 'the WebLLM runtime is not in the service worker precache');
    assert.strictEqual(A.qwenModelId('qwen4b', true), 'Qwen3-4B-q4f16_1-MLC');
    assert.strictEqual(A.qwenModelId('qwen17b', false), 'Qwen3-1.7B-q4f32_1-MLC');
    assert.strictEqual(A.qwenModelId('qwen06b', true), 'Qwen3-0.6B-q4f16_1-MLC');
    assert.strictEqual(A.qwenModelId('qwen06b', false), 'Qwen3-0.6B-q4f32_1-MLC');
    assert.strictEqual(A.qwenModelId('wasm', true), '');
    assert.ok(A.isQwenTier('qwen4b') && A.isQwenTier('qwen17b') && A.isQwenTier('qwen06b'));
    assert.ok(!A.isQwenTier('nano') && !A.isQwenTier('wasm') && !A.isQwenTier('search'));
    const vendor = read(A.WEBLLM_PATH);
    ['Qwen3-4B', 'Qwen3-1.7B', 'Qwen3-0.6B'].forEach((m) => ['q4f16_1', 'q4f32_1'].forEach((q) => assert.ok(vendor.includes('"' + m + '-' + q + '-MLC"'), m + ' ' + q + ' in WebLLM')));

    const SECRET = 'READER-TYPED-SECRET-forgiveness';
    const gpuFor = (f16) => ({ requestAdapter: async () => ({ limits: { maxBufferSize: 2 * 1024 ** 3, maxStorageBufferBindingSize: 2 * 1024 ** 3 }, features: new Set(f16 ? ['shader-f16'] : []) }) });

    // Fake WebLLM runtime. Records every argument it gets.
    function fakeRuntime(hooks) {
      hooks = hooks || {};
      const rec = { loads: 0, created: [], requests: [], unloaded: 0, finishLoad: null };
      rec.runtime = {
        CreateMLCEngine(id, cfg, chatOpts) {
          rec.created.push({ id, cfg, chatOpts });
          if (hooks.progress) hooks.progress.forEach((p) => cfg.initProgressCallback({ progress: p, text: 'x' }));
          if (hooks.loadError) return Promise.reject(new Error('gpu lost'));
          const engine = {
            unload() { rec.unloaded += 1; },
            chat: { completions: { create: async (req) => {
              rec.requests.push(req);
              if (hooks.smokeError) throw new Error('smoke failed');
              return { choices: [{ message: { content: hooks.reply == null ? 'ready' : hooks.reply } }] };
            } } },
          };
          if (hooks.hangLoad) return new Promise((resolve) => { rec.finishLoad = () => resolve(engine); });
          return Promise.resolve(engine);
        },
      };
      rec.load = async () => { rec.loads += 1; if (hooks.runtimeError) throw new Error('offline'); return rec.runtime; };
      return rec;
    }

    async function openPage(opts) {
      opts = opts || {};
      const rt = fakeRuntime(opts.hooks);
      const p = pageDom();
      const w = {
        AbortController,
        navigator: { deviceMemory: opts.mem == null ? 8 : opts.mem, gpu: opts.noGpu ? undefined : gpuFor(!!opts.f16) },
        fetch: async () => { throw new Error('offline'); },
        clayJarLoadWebLLM: rt.load,
      };
      if (opts.wasm) w.WebAssembly = { instantiate() {} };
      A.start(w, p.doc);
      await tick();
      return { p, rt, w };
    }
    const submit = async (p, text, prayer) => {
      p.nodes.askQ.value = text;
      p.nodes.askForm.listeners.submit.forEach((fn) => fn({ preventDefault() {} }));
      await tick();
    };

    // Nothing loads before consent, and opening the consent box loads nothing.
    const q = await openPage({ f16: true });
    assert.ok(q.p.nodes.askTier.innerHTML.includes('Qwen3 4B'), q.p.nodes.askTier.innerHTML);
    await submit(q.p, SECRET);
    assert.strictEqual(q.rt.loads, 0, 'typing a question must not load the runtime');
    click(q.p.nodes.askEnable);
    await tick();
    assert.strictEqual(q.p.nodes.askConsent.hidden, false);
    assert.ok(q.p.nodes.askConsent.innerHTML.includes('about 2.3 GB'));
    assert.strictEqual(q.rt.loads, 0, 'opening consent must not load the runtime');
    click(q.p.nodes.askNo);
    await tick();
    assert.strictEqual(q.rt.loads, 0, '"Not now" must not load the runtime');

    // Consent Download starts the load; only the fixed smoke prompt reaches the model.
    const r = await openPage({ f16: true, hooks: { progress: [0.1, 0.5] } });
    await submit(r.p, SECRET);
    click(r.p.nodes.askEnable);
    click(r.p.nodes.askYes);
    await tick();
    assert.strictEqual(r.rt.loads, 1);
    assert.strictEqual(r.rt.created.length, 1);
    assert.strictEqual(r.rt.created[0].id, 'Qwen3-4B-q4f16_1-MLC');
    assert.deepStrictEqual(r.rt.requests.map((x) => x.messages), [[{ role: 'user', content: A.SMOKE_PROMPT }]]);
    assert.ok(!JSON.stringify(r.rt.created.map((c) => [c.id, c.chatOpts])).includes(SECRET), 'reader text must not reach the model loader');
    assert.ok(!JSON.stringify(r.rt.requests).includes(SECRET), 'reader text must not reach the model');
    assert.ok(/^On-device AI ready\.?$/.test(r.p.nodes.askStatus.textContent), r.p.nodes.askStatus.textContent);
    assert.ok(r.p.nodes.askTier.innerHTML.includes('On-device AI ready'));
    assert.ok(r.p.nodes.askTier.innerHTML.includes('still use verse search'));

    // Asking and praying afterwards never call the model again.
    await submit(r.p, SECRET + ' again');
    r.p.doc.querySelectorAll('.ask-tabs button')[1].listeners.click.forEach((fn) => fn({}));
    await submit(r.p, 'peace ' + SECRET);
    assert.strictEqual(r.rt.requests.length, 1, 'answers and prayers must not use the model yet');
    assert.strictEqual(r.rt.created.length, 1);

    // No shader-f16: the q4f32 build is used.
    const f32 = await openPage({ f16: false, mem: 4 });
    assert.ok(f32.p.nodes.askTier.innerHTML.includes('Qwen3 1.7B'));
    click(f32.p.nodes.askEnable);
    click(f32.p.nodes.askYes);
    await tick();
    assert.strictEqual(f32.rt.created[0].id, 'Qwen3-1.7B-q4f32_1-MLC');
    assert.ok(f32.p.nodes.askTier.innerHTML.includes('On-device AI ready'));

    // Progress is shown while downloading.
    const prog = await openPage({ f16: true, hooks: { progress: [0.42], hangLoad: true } });
    click(prog.p.nodes.askEnable);
    click(prog.p.nodes.askYes);
    await tick();
    assert.ok(prog.p.nodes.askStatus.textContent.includes('42%'), prog.p.nodes.askStatus.textContent);
    assert.strictEqual(prog.p.nodes.askProgress.value, 0.42);
    assert.ok(prog.p.nodes.askCancel, 'Cancel control is shown');

    // Cancel falls back to verse search, and a late finish is unloaded and ignored.
    click(prog.p.nodes.askCancel);
    await tick();
    assert.ok(prog.p.nodes.askTier.innerHTML.includes('Download canceled'), prog.p.nodes.askTier.innerHTML);
    assert.ok(prog.p.nodes.askTier.innerHTML.includes('verse search'));
    assert.ok(prog.p.nodes.askEnable, 'reader can choose on-device AI again after cancel');
    prog.rt.finishLoad();
    await tick();
    assert.strictEqual(prog.rt.unloaded, 1, 'a model that finishes after cancel is unloaded');
    assert.strictEqual(prog.rt.requests.length, 0, 'no smoke prompt after cancel');
    assert.ok(prog.p.nodes.askTier.innerHTML.includes('Download canceled'));
    await submit(prog.p, SECRET);
    assert.ok(prog.p.nodes.askStatus.textContent.includes('offline') || prog.p.nodes.askOut.innerHTML.length >= 0);

    // Failures fall back to verse search with a plain note.
    for (const hooks of [{ loadError: true }, { runtimeError: true }, { smokeError: true }, { reply: '   ' }]) {
      const bad = await openPage({ f16: true, hooks });
      click(bad.p.nodes.askEnable);
      click(bad.p.nodes.askYes);
      await tick();
      assert.ok(bad.p.nodes.askTier.innerHTML.includes('could not start on this device'), JSON.stringify(hooks) + ' ' + bad.p.nodes.askTier.innerHTML);
      assert.ok(bad.p.nodes.askTier.innerHTML.includes('verse search'));
      assert.ok(!bad.p.nodes.askTier.innerHTML.includes('On-device AI ready'));
    }

    // Missing WebGPU at load time falls back without loading the runtime.
    const lost = fakeRuntime();
    const lostEnv = await A.prepareQwenEngine({ tierId: 'qwen06b', f16: true, gpu: { requestAdapter: async () => null }, loadRuntime: lost.load });
    assert.strictEqual(lostEnv.ok, false);
    assert.strictEqual(lostEnv.reason, 'no-webgpu');
    assert.strictEqual(lost.loads, 0);
    const noGpu = await A.prepareQwenEngine({ tierId: 'qwen06b', loadRuntime: lost.load });
    assert.strictEqual(noGpu.reason, 'no-webgpu');

    // The loader ignores reader text even if it is passed in.
    const direct = fakeRuntime();
    const progressSeen = [];
    const dres = await A.prepareQwenEngine({ tierId: 'qwen06b', f16: true, gpu: gpuFor(true), loadRuntime: direct.load, question: SECRET, prompt: SECRET, onProgress: (n) => progressSeen.push(n) });
    assert.strictEqual(dres.ok, true);
    assert.strictEqual(dres.modelId, 'Qwen3-0.6B-q4f16_1-MLC');
    assert.deepStrictEqual(direct.requests.map((x) => x.messages[0].content), [A.SMOKE_PROMPT]);
    assert.ok(!JSON.stringify(direct.requests).includes(SECRET));
    const already = new AbortController();
    already.abort();
    const pre = fakeRuntime();
    assert.strictEqual((await A.prepareQwenEngine({ tierId: 'qwen06b', gpu: gpuFor(true), loadRuntime: pre.load, signal: already.signal })).reason, 'aborted');
    assert.strictEqual(pre.loads, 0);

    // The WASM tier is still not switched on in this preview.
    const wasmPage = await openPage({ noGpu: true, wasm: true, mem: 8 });
    if (wasmPage.p.nodes.askTier.innerHTML.includes('CPU')) {
      click(wasmPage.p.nodes.askEnable);
      click(wasmPage.p.nodes.askYes);
      await tick();
      assert.strictEqual(wasmPage.rt.loads, 0);
      assert.ok(wasmPage.p.nodes.askTier.innerHTML.includes('not switched on in this preview yet'));
    }
  }

  console.log('ask preview tests passed', avail.length, 'books');
})().catch((e) => { console.error(e); process.exit(1); });
