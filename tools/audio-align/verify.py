#!/usr/bin/env python3
"""Independent check of the word timings with a second model (faster-whisper, MIT).

Transcribes a recording without being told the text, matches the words it hears to
the displayed words, and reports how far apart the two models put each word start.
Usage: verify.py --repo . --audio CACHE --align DIR --out FILE --keys key [key ...]
"""
import argparse, difflib, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import align

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--repo', default='.'); p.add_argument('--audio', required=True); p.add_argument('--align', required=True)
    p.add_argument('--out', required=True); p.add_argument('--keys', nargs='+', required=True); p.add_argument('--model', default='small.en')
    a = p.parse_args()
    from faster_whisper import WhisperModel
    model = WhisperModel(a.model, device='cpu', compute_type='int8')
    recs = {r[0]: r for r in align.recordings(a.repo, a.audio)}
    out = open(a.out, 'w')
    for key in a.keys:
        _, voice, bid, num, _, src = recs[key]
        rel = key + '.opus' if key.startswith('corrections/') else '%s/%s/%d.opus' % (voice, bid, num)
        path = align.fetch(align.HF + rel, os.path.join(a.audio, rel)) if src == align.HF else src + rel
        book = json.load(open(os.path.join(a.repo, 'data/books', bid + '.json')))
        ch = next(c for c in book['chapters'] if c['n'] == num)
        al = json.load(open(os.path.join(a.align, key + '.json')))
        heard = []
        segments, _ = model.transcribe(align.decode_audio(path).copy(), word_timestamps=True, condition_on_previous_text=False)
        for s in segments:
            for w in s.words:
                heard += [(x, w.start) for x in align.spoken(w.word)]
        ref = []                                     # (letters, start, verse)
        for kind, v, toks in align.items_for(book, ch):
            row = al['w'].get(str(v)) if kind == 'verse' else al.get(kind)
            for tok, t in zip(toks, row or []):
                for n, part in enumerate(align.spoken(tok)):
                    ref.append((part, t[0] / 100 if n == 0 else None, v if kind == 'verse' else kind))
        m = difflib.SequenceMatcher(None, [r[0] for r in ref], [h[0] for h in heard], autojunk=False)
        diffs, far, matched, verses, hit = [], [], 0, {}, {}
        for r in ref: verses[r[2]] = verses.get(r[2], 0) + 1
        for i, j, n in m.get_matching_blocks():
            for k in range(n):
                word, t, v = ref[i + k]
                matched += 1; hit[v] = hit.get(v, 0) + 1
                if t is None or n < 3: continue      # isolated matches are not reliable anchors
                d = round(t - heard[j + k][1], 2)
                diffs.append(d)
                if abs(d) > 0.6: far.append([v, word, t, round(heard[j + k][1], 2)])
        unheard = [v for v, n in verses.items() if n >= 4 and hit.get(v, 0) / n < 0.4]
        out.write(json.dumps({'key': key, 'ref': len(ref), 'matched': matched, 'diffs': diffs, 'far': far[:40], 'nfar': len(far), 'unheard': unheard}) + '\n'); out.flush()
        if src == align.HF: os.remove(path)
        print(key, matched, len(ref), len(far), unheard[:5], flush=True)

if __name__ == '__main__':
    main()
