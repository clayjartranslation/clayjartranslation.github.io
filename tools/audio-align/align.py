#!/usr/bin/env python3
"""Force-align each chapter recording to the exact displayed Scripture, word by word.

Model: facebook/wav2vec2-base-960h (Apache-2.0), ONNX export Xenova/wav2vec2-base-960h.
Times come only from the audio; nothing is estimated from word length or duration.

Usage: align.py --model model.onnx --repo . --audio CACHE_DIR --out audio/align
                [--voices a,b] [--shard i/n] [--only voice/book/ch ...]
"""
import argparse, ctypes, difflib, hashlib, json, os, re, subprocess, sys, time, unicodedata, urllib.request
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
HF = 'https://huggingface.co/datasets/pdoggjoe/clay-jar-translation-audio/resolve/main/'
VOICES = ['af_heart', 'am_michael', 'drama_f', 'drama_m']
VOCAB = {'|': 4, "'": 27}
for i, c in enumerate('ETAONIHSRDLUMWCFGYPBVKXJQZ'):
    VOCAB[c] = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31][i]
INV = {v: k for k, v in VOCAB.items()}
# Must match wordTokens() in js/bible-in-a-year.js.
TOKEN = re.compile(r'[^\s\u2014\u2013]+[\u2014\u2013]*|[\u2014\u2013]+')
FRAME = 320 / 16000.0

ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = '_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()

def number_words(n):
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + (' ' + ONES[n % 10] if n % 10 else '')
    if n < 1000: return ONES[n // 100] + ' hundred' + (' ' + number_words(n % 100) if n % 100 else '')
    for size, name in ((10**6, 'million'), (1000, 'thousand')):
        if n >= size: return number_words(n // size) + ' ' + name + (' ' + number_words(n % size) if n % size else '')

def spoken(word):
    """Letters the acoustic model can match for one displayed word."""
    w = word.replace('\u2019', "'").replace('æ', 'ae').replace('Æ', 'AE')
    w = re.sub(r'(?<=\d),(?=\d)', '', w)
    for sign, alone, after in (('\u00bd', 'half', 'a half'), ('\u00bc', 'a quarter', 'a quarter'),
                               ('\u00be', 'three quarters', 'three quarters'), ('\u2153', 'a third', 'a third')):
        w = re.sub(r'(?<=\d)' + sign, ' and ' + after + ' ', w).replace(sign, ' ' + alone + ' ')
    def fraction(m):
        n, d = int(m.group(1)), int(m.group(2))
        name = {2: 'half', 3: 'third', 4: 'quarter', 5: 'fifth', 6: 'sixth', 8: 'eighth', 10: 'tenth'}.get(d)
        if not name: return m.group(0)
        return ' ' + number_words(n) + ' ' + (name if n == 1 else 'halves' if d == 2 else name + 's') + ' '
    w = re.sub(r'(\d+)/(\d+)', fraction, w)
    w = re.sub(r'\d+', lambda m: ' ' + number_words(int(m.group())) + ' ', w)
    w = unicodedata.normalize('NFKD', w).upper()
    w = re.sub(r"[^A-Z' -]", ' ', w).replace('-', ' ')
    return [p for p in (x.strip("'") for x in w.split()) if p]

def plain(text):
    return re.sub(r'\{[a-z]+\}', '', text)

def chapter_hash(ch):
    s = '\n'.join(v['text'] for v in ch['verses']) + ('\n' + ch['title'] if ch.get('title') else '')
    return hashlib.sha256(s.encode()).hexdigest()[:12]

def items_for(book, ch):
    items = [('intro', 0, TOKEN.findall('%s, chapter %d.' % (book['name'], ch['n'])))]
    if ch.get('title'): items.append(('title', 0, TOKEN.findall(plain(ch['title']))))
    for v in ch['verses']: items.append(('verse', v['v'], TOKEN.findall(plain(v['text']))))
    return items

def decode_audio(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'],
                         check=True, stdout=subprocess.PIPE).stdout
    return np.frombuffer(raw, np.float32)

def emissions(sess, audio):
    """Log-probabilities at 50 frames a second, computed in overlapping windows."""
    step, ctx = 320 * 1000, 320 * 100          # 20 s kept, 2 s context each side
    x = (audio - audio.mean()) / (audio.std() + 1e-7)
    total = max(1, len(x) // 320)
    out = []
    for start in range(0, len(x), step):
        a, b = max(0, start - ctx), min(len(x), start + step + ctx)
        piece = x[a:b]
        if len(piece) < 1600: piece = np.pad(piece, (0, 1600 - len(piece)))
        logits = sess.run(None, {'input_values': piece[None].astype(np.float32)})[0][0]
        lead = (start - a) // 320
        keep = logits[lead:lead + step // 320] if start + step < len(x) else logits[lead:]
        out.append(keep)
        if start + step >= len(x): break
    z = np.concatenate(out)[:total]
    z = z - z.max(1, keepdims=True)
    return (z - np.log(np.exp(z).sum(1, keepdims=True))).astype(np.float32)

_lib = None
def lib():
    global _lib
    if _lib is None:
        so = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'cjt_viterbi.so')
        subprocess.run(['gcc', '-O3', '-march=native', '-shared', '-fPIC', os.path.join(HERE, 'viterbi.c'), '-o', so], check=True)
        _lib = ctypes.CDLL(so)
    return _lib

def forced_align(em, items):
    words = []                                   # (item index, word index, letters)
    for i, (_, _, toks) in enumerate(items):
        for j, t in enumerate(toks):
            for part in spoken(t): words.append((i, j, part))
    tok, skip, owner = [-1], [1], [-1]           # leading star: anything before the first word
    prev = None
    for k, (i, j, part) in enumerate(words):
        if k:
            tok.append(0); owner.append(-1); skip.append(1)
            tok.append(VOCAB['|']); owner.append(-1); skip.append(1)
            if words[k - 1][0] != i:             # between verses, allow unexpected speech
                tok += [0, -1]; owner += [-1, -1]; skip += [1, 1]
            prev = VOCAB['|']
        for c in part:
            t = VOCAB[c]
            tok.append(0); owner.append(-1); skip.append(0 if t == prev else 1)
            tok.append(t); owner.append(k); skip.append(0)
            prev = t
    tok += [0, -1]; owner += [-1, -1]; skip += [1, 1]
    tok = np.array(tok, np.int32); skip = np.array(skip, np.uint8)
    star = (em[:, 1:].max(1) - 2.0).astype(np.float32)   # costly, so it is used only when the text cannot explain the audio
    path = np.zeros(len(em), np.int32)
    rc = lib().align(em.ctypes.data_as(ctypes.c_void_p), len(em), em.shape[1], tok.ctypes.data_as(ctypes.c_void_p),
                     skip.ctypes.data_as(ctypes.c_void_p), len(tok), star.ctypes.data_as(ctypes.c_void_p),
                     path.ctypes.data_as(ctypes.c_void_p))
    if rc: raise RuntimeError('alignment failed %d' % rc)
    first = [None] * len(words); last = [None] * len(words); score = [[] for _ in words]
    extra = []                                   # [start, seconds] of speech not explained by the text
    run = None
    for t, s in enumerate(path):
        k = owner[s]
        if k >= 0:
            if first[k] is None: first[k] = t
            last[k] = t
            score[k].append(float(np.exp(em[t, tok[s]])))
        voiced = tok[s] < 0 and int(em[t].argmax()) not in (0, 4)
        if tok[s] < 0:
            if run is None: run = [t, 0]
            run[1] += int(voiced)
        elif run is not None:
            if run[1] * FRAME >= 0.3: extra.append([round(run[0] * FRAME, 2), round(run[1] * FRAME, 2)])
            run = None
    if run is not None and run[1] * FRAME >= 0.3: extra.append([round(run[0] * FRAME, 2), round(run[1] * FRAME, 2)])
    return words, first, last, [sum(x) / len(x) if x else 0.0 for x in score], extra

def heard_text(em, a, b):
    ids = em[a:b].argmax(1); out = []; p = None
    for i in ids:
        if i != p and i in INV: out.append(INV[i])
        p = i
    return ''.join(out).replace('|', ' ').strip()

def process(sess, repo, audio_path, book, ch):
    audio = decode_audio(audio_path)
    em = emissions(sess, audio)
    items = items_for(book, ch)
    words, first, last, score, extra = forced_align(em, items)
    times = [[None] * len(it[2]) for it in items]
    sc = [[] for _ in items]
    for k, (i, j, _) in enumerate(words):
        a, b = int(round(first[k] * FRAME * 100)), int(round((last[k] + 1) * FRAME * 100))
        if times[i][j] is None: times[i][j] = [a, b]
        else: times[i][j][1] = b
        sc[i].append(score[k])
    result = {'h': chapter_hash(ch), 'dur': round(len(audio) / 16000.0, 2), 'w': {}}
    quality = []
    for i, (kind, v, toks) in enumerate(items):
        row = times[i]
        for j in range(len(row)):                # punctuation-only tokens share the neighbouring word's time
            if row[j] is None:
                before = next((row[x] for x in range(j - 1, -1, -1) if row[x]), None)
                after = next((row[x] for x in range(j + 1, len(row)) if row[x]), None)
                if before: row[j] = [before[1], before[1]]
                elif after: row[j] = [after[0], after[0]]
        if not toks or any(x is None for x in row): continue
        if kind == 'verse': result['w'][str(v)] = row
        else: result[kind] = row
        ks = [k for k, w in enumerate(words) if w[0] == i]
        if ks:
            ref = ' '.join(words[k][2] for k in ks)
            hyp = heard_text(em, first[ks[0]], last[ks[-1]] + 1)
            sim = difflib.SequenceMatcher(None, ref.replace(' ', ''), hyp.replace(' ', ''), autojunk=False).ratio()
            quality.append([kind, v, round(float(np.mean(sc[i])), 3), round(sim, 3), ref, hyp])
    return result, quality, extra

def fetch(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 200: return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    for attempt in range(6):
        try:
            urllib.request.urlretrieve(url, dest + '.part'); os.replace(dest + '.part', dest); return dest
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            time.sleep(10 * (attempt + 1))
        except Exception:
            time.sleep(5 * (attempt + 1))
    raise RuntimeError('download failed ' + url)

def recordings(repo, cache):
    """Every recording the site can play, as (key, voice, book, chapter, hash, source)."""
    remote = json.load(open(fetch(HF + 'index.json', cache + '/index.json')))['voices']
    local = json.load(open(os.path.join(repo, 'audio/drama-supplement/index.json')))['voices']
    out = []
    for voice in VOICES:
        for book, chs in remote.get(voice, {}).items():
            for n, h in chs.items(): out.append(('%s/%s/%s' % (voice, book, n), voice, book, int(n), h, HF))
        for book, chs in local.get(voice, {}).items():
            for n, h in chs.items():
                out.append(('local/%s/%s/%s' % (voice, book, n), voice, book, int(n), h, os.path.join(repo, 'audio/drama-supplement') + '/'))
    corr = {1: '915b14c60713', 2: '425d3717ed40', 3: 'b908bfa6faac'}
    for n, tag in corr.items():
        out.append(('corrections/af-heart-revelation-%d-%s' % (n, tag), 'af_heart', 'revelation', n, None, os.path.join(repo, 'audio') + '/'))
    return sorted(out)

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--model', required=True); p.add_argument('--repo', default='.'); p.add_argument('--audio', required=True)
    p.add_argument('--out', required=True); p.add_argument('--shard', default='0/1'); p.add_argument('--only', nargs='*')
    p.add_argument('--threads', type=int, default=0)
    a = p.parse_args()
    import onnxruntime as ort
    so = ort.SessionOptions(); so.intra_op_num_threads = a.threads or os.cpu_count()
    sess = ort.InferenceSession(a.model, so, providers=['CPUExecutionProvider'])
    todo = recordings(a.repo, a.audio)
    i, n = map(int, a.shard.split('/'))
    todo = todo[i::n]
    if a.only: todo = [r for r in recordings(a.repo, a.audio) if r[0] in a.only]
    books, missing, failed, done = {}, [], [], 0
    os.makedirs(a.out, exist_ok=True)
    report = open(os.path.join(a.out, 'quality-%d.jsonl' % i), 'w')
    t0 = time.time()
    for key, voice, bid, num, h, src in todo:
        try:
            if bid not in books: books[bid] = json.load(open(os.path.join(a.repo, 'data/books', bid + '.json')))
            book = books[bid]; ch = next(c for c in book['chapters'] if c['n'] == num)
            if h and chapter_hash(ch) != h: missing.append([key, 'text-changed']); continue
            rel = key + '.opus' if key.startswith('corrections/') else '%s/%s/%d.opus' % (voice, bid, num)
            path = fetch(HF + rel, os.path.join(a.audio, rel)) if src == HF else src + rel
            if not path or not os.path.exists(path): missing.append([key, 'no-audio']); continue
            result, quality, extra = process(sess, a.repo, path, book, ch)
            dest = os.path.join(a.out, key + '.json'); os.makedirs(os.path.dirname(dest), exist_ok=True)
            json.dump(result, open(dest, 'w'), separators=(',', ':'))
            weak = [q for q in quality if q[3] < 0.75 or q[2] < 0.5]
            report.write(json.dumps({'key': key, 'sim': round(float(np.mean([q[3] for q in quality])), 3), 'n': len(quality), 'weak': weak, 'extra': extra}) + '\n')
            report.flush(); done += 1
            if src == HF: os.remove(path)
            if done % 25 == 0: print(done, len(todo), round(time.time() - t0), flush=True)
        except Exception as e:
            failed.append([key, repr(e)]); print('FAIL', key, repr(e), flush=True)
    json.dump({'done': done, 'missing': missing, 'failed': failed}, open(os.path.join(a.out, 'status-%d.json' % i), 'w'))

if __name__ == '__main__':
    main()
