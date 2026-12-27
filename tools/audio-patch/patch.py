#!/usr/bin/env python3
"""Re-record only the verses that contain an approved name, and splice them into the
existing chapter recording. All other Opus packets are copied untouched.

Usage: patch.py --model kokoro-v1.0.onnx --voices voices-v1.0.bin --align-model model.onnx
                --cache DIR --out DIR [--shard i/n] [--only key ...]
"""
import argparse, json, os, re, struct, subprocess, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path[:0] = [os.path.join(REPO, 'tools/audio-align'), os.path.join(REPO, 'tools/audio-pronunciation')]
import align, pronunciation

NAMES = json.load(open(os.path.join(REPO, 'tools/audio-pronunciation/approved-names.json')))
NAME_RX = re.compile(r'\b(' + '|'.join(map(re.escape, NAMES)) + r')\b')
# Fixes already in the published audio that a re-recorded verse must keep.
KEEP = {'prophesy': 'pɹˈɑːfəsˌaɪ', 'Prophesy': 'pɹˈɑːfəsˌaɪ', 'prophesying': 'pɹˈɑːfəsˌaɪɪŋ', 'Prophesying': 'pɹˈɑːfəsˌaɪɪŋ'}
ALL = dict(pronunciation.IPA); ALL.update(KEEP); ALL.update(NAMES)
pronunciation.IPA = ALL
pronunciation.RX = re.compile(r"\b(" + "|".join(re.escape(k) for k in sorted(ALL, key=len, reverse=True)) + r")([’']s)?\b")
RATE = 24000

def speakable(text):
    t = align.plain(text).replace('\n', ' ')
    def digits(word):
        if not re.search(r'[\u00bd\u00bc\u00be\u2153]|\d/\d', word): return word
        tail = re.search(r'[^\w\u00bd\u00bc\u00be\u2153]*$', word).group()
        return ' '.join(align.spoken(word)).lower() + tail
    return ' '.join(digits(w) for w in t.split())

def render(tts, voice, text, speed):
    audio, sr = pronunciation.speak(tts, text, voice, speed)
    assert sr == RATE
    loud = np.where(np.abs(audio) > 0.006)[0]
    return audio[max(0, loud[0] - 240): loud[-1] + 960] if len(loud) else audio

def pages(data):
    """Packets and last granule position of an Ogg stream."""
    at, parts, packets, granule, serial = 0, b'', [], 0, 0
    while at + 27 <= len(data):
        assert data[at:at + 4] == b'OggS'
        granule, serial = struct.unpack_from('<qI', data, at + 6)
        n = data[at + 26]; body = at + 27 + n
        for length in data[at + 27:at + 27 + n]:
            parts += data[body:body + length]; body += length
            if length < 255: packets.append(parts); parts = b''
        at = body
    return packets, granule, serial

def samples(packet):
    config, code = packet[0] >> 3, packet[0] & 3
    size = [480, 960, 1920, 2880][config % 4] if config < 12 else [480, 960][config % 2] if config < 16 else [120, 240, 480, 960][config % 4]
    return size * (1 if code == 0 else (packet[1] & 63) if code == 3 else 2)

CRC = []
for i in range(256):
    r = i << 24
    for _ in range(8): r = ((r << 1) ^ 0x04c11db7 if r & 0x80000000 else r << 1) & 0xffffffff
    CRC.append(r)

def page(packets, flags, granule, serial, seq):
    lacing = []
    for p in packets: lacing += [255] * (len(p) // 255) + [len(p) % 255]
    body = bytearray(b'OggS' + struct.pack('<BBqIIIB', 0, flags, granule, serial, seq, 0, len(lacing)) + bytes(lacing) + b''.join(packets))
    crc = 0
    for b in body: crc = ((crc << 8) ^ CRC[(crc >> 24) ^ b]) & 0xffffffff
    struct.pack_into('<I', body, 22, crc)
    return bytes(body)

def write_ogg(path, head, tags, audio, trim, serial):
    out = [page([head], 2, 0, serial, 0), page([tags], 0, 0, serial, 1)]
    total = 0
    for i in range(0, len(audio), 50):
        group = audio[i:i + 50]; total += sum(map(samples, group)); last = i + 50 >= len(audio)
        out.append(page(group, 4 if last else 0, total - (trim if last else 0), serial, len(out)))
    open(path, 'wb').write(b''.join(out))

def encode(pcm, tmp):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus',
                    '-b:a', '32k', '-application', 'voip', '-frame_duration', '20', tmp], input=pcm.astype(np.float32).tobytes(), check=True)
    return pages(open(tmp, 'rb').read())[0][2:]

def targets(book, ch):
    """(kind, verse) of every spoken segment that contains an approved name."""
    out = []
    if NAME_RX.search(book['name']): out.append(('intro', 0))
    if ch.get('title') and NAME_RX.search(align.plain(ch['title'])): out.append(('title', 0))
    out += [('verse', v['v']) for v in ch['verses'] if NAME_RX.search(align.plain(v['text']))]
    return out

def jobs(cache):
    out = []
    books = {}
    for key, voice, bid, num, h, src in align.recordings(REPO, cache):
        if voice not in ('af_heart', 'am_michael'): continue
        if bid not in books: books[bid] = json.load(open(os.path.join(REPO, 'data/books', bid + '.json')))
        ch = next(c for c in books[bid]['chapters'] if c['n'] == num)
        if targets(books[bid], ch): out.append((key, voice, books[bid], ch, src))
    return out

def patch(tts, sess, job, cache, out):
    key, voice, book, ch, src = job
    local = key.startswith('corrections/')
    rel = key if local else '%s/%s/%d' % (voice, book['id'] if 'id' in book else key.split('/')[1], ch['n'])
    if src == align.HF:
        path = align.fetch(align.HF + rel + '.opus', os.path.join(cache, rel + '.opus'))
        meta = json.load(open(align.fetch(align.HF + rel + '.json', os.path.join(cache, rel + '.json'))))
    else:
        path, meta = src + rel + '.opus', json.load(open(src + rel + '.json'))
    old = json.load(open(os.path.join(REPO, 'audio/align', key + '.json')))
    data = open(path, 'rb').read()
    packets, final, serial = pages(data)
    head, tags, audio = packets[0], packets[1], packets[2:]
    preskip = head[10] | head[11] << 8
    start = np.cumsum([0] + [samples(p) for p in audio])        # 48 kHz decode position of each packet
    trim = int(start[-1] - final)
    pcm = align.decode_audio(path)                               # 16 kHz, for loudness
    items = align.items_for(book, ch)
    spans = []                                                   # (kind, verse, first, last) of spoken segments, in order
    for kind, v, toks in items:
        row = old['w'].get(str(v)) if kind == 'verse' else old.get(kind)
        if row: spans.append((kind, v, row[0][0] / 100, row[-1][1] / 100))
    wanted = targets(book, ch)
    new_audio, cursor, moved, edits, log = [], 0, 0, [], []
    for i, (kind, v, a, b) in enumerate(spans):
        if (kind, v) not in wanted: continue
        prev_end = spans[i - 1][3] if i else 0.0
        next_start = spans[i + 1][2] if i + 1 < len(spans) else old['dur']
        cut_a = max(min(a, prev_end + 0.06), a - 0.10)
        cut_b = min(max(b, next_start - 0.06), b + 0.30)
        ia = max(cursor, int(np.searchsorted(start, cut_a * 48000 + preskip, 'right') - 1))
        ib = int(np.searchsorted(start, cut_b * 48000 + preskip, 'left'))
        ib = min(max(ib, ia + 1), len(audio))
        if kind == 'intro': text = '%s, chapter %d.' % (book['name'], ch['n'])
        elif kind == 'title': text = speakable(ch['title'])
        else: text = speakable(next(x for x in ch['verses'] if x['v'] == v)['text'])
        speech = render(tts, voice, text, 1.0)
        ratio = (len(speech) / RATE - 0.05) / max(0.3, b - a)     # keep the narrator's pace
        if abs(ratio - 1) > 0.05:
            speech = render(tts, voice, text, float(np.clip(ratio, 0.85, 1.12)))
        ref = pcm[int(a * 16000):int(b * 16000)]
        rms = lambda x: float(np.sqrt(np.mean(x[np.abs(x) > 0.01] ** 2))) if np.any(np.abs(x) > 0.01) else 0.0
        if rms(speech) and rms(ref): speech = speech * min(2.0, max(0.5, rms(ref) / rms(speech)))
        speech = np.clip(speech, -0.99, 0.99)
        lead = int(max(0.0, a - (start[ia] - preskip) / 48000) * RATE)
        tail = int(max(0.04, (start[ib] - preskip) / 48000 - b) * RATE)
        piece = encode(np.concatenate([np.zeros(lead), speech, np.zeros(tail)]), os.path.join(out, 'piece.opus'))
        new_audio += audio[cursor:ia] + piece
        delta = (sum(map(samples, piece)) - int(start[ib] - start[ia])) / 48000
        edits.append(((start[ia] - preskip) / 48000, (start[ib] - preskip) / 48000, moved + 0.0, delta, kind, v, lead / RATE))
        moved += delta; cursor = ib
        log.append([kind, v, round(len(speech) / RATE, 2), round(b - a, 2)])
    new_audio += audio[cursor:]
    dest = os.path.join(out, 'audio', rel); os.makedirs(os.path.dirname(dest), exist_ok=True)
    write_ogg(dest + '.opus', head, tags, new_audio, max(0, trim), serial)

    def shift(t):
        """Where an old time falls in the patched recording."""
        add = 0.0
        for s, e, before, delta, kind, v, lead in edits:
            if t >= e - 0.001: add = before + delta
            elif t >= s - 0.001: return round(s + before + lead, 2)
        return round(t + add, 2)
    fresh = align.decode_audio(dest + '.opus')
    meta = dict(meta)
    meta['v'] = {k: shift(t) for k, t in meta['v'].items()}
    for k in ('title', 'intro'):
        if isinstance(meta.get(k), (int, float)): meta[k] = shift(meta[k])
    meta['d'] = round(len(fresh) / 16000, 2)
    meta['names'] = 1
    json.dump(meta, open(dest + '.json', 'w'), separators=(',', ':'))
    # Fresh word timings, measured from the patched audio.
    result, quality, extra = align.process(sess, REPO, dest + '.opus', book, ch)
    al = os.path.join(out, 'align', key + '.json'); os.makedirs(os.path.dirname(al), exist_ok=True)
    json.dump(result, open(al, 'w'), separators=(',', ':'))
    changed = {(k, v) for k, v in wanted}
    check = [q for q in quality if (q[0], q[1]) in changed]
    drift = [abs(result['w'][k][0][0] - old['w'][k][0][0]) / 100 - abs(shift(old['w'][k][0][0] / 100) - old['w'][k][0][0] / 100)
             for k in old['w'] if k in result['w'] and ('verse', int(k)) not in changed]
    if src == align.HF: os.remove(path)
    return {'key': key, 'segments': log, 'sim': [q[3] for q in check], 'weak': [q for q in check if q[3] < 0.75],
            'extra': extra, 'missing': len(old['w']) - len(result['w']), 'maxdrift': round(max(drift, default=0), 2)}

def main():
    p = argparse.ArgumentParser()
    for a in ('--model', '--voices', '--align-model', '--cache', '--out'): p.add_argument(a, required=True)
    p.add_argument('--shard', default='0/1'); p.add_argument('--only', nargs='*')
    a = p.parse_args()
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    tts = Kokoro(a.model, a.voices); sess = ort.InferenceSession(a.align_model, providers=['CPUExecutionProvider'])
    todo = jobs(a.cache); i, n = map(int, a.shard.split('/'))
    todo = [j for j in todo if j[0] in a.only] if a.only else todo[i::n]
    for j in todo: j[2].setdefault('id', j[0].split('/')[1] if not j[0].startswith('corrections/') else 'revelation')
    os.makedirs(a.out, exist_ok=True)
    report = open(os.path.join(a.out, 'report-%d.jsonl' % i), 'w')
    for k, job in enumerate(todo):
        try: row = patch(tts, sess, job, a.cache, a.out)
        except Exception as e: row = {'key': job[0], 'error': repr(e)}
        report.write(json.dumps(row) + '\n'); report.flush()
        print(k + 1, len(todo), row['key'], row.get('error', ''), flush=True)

if __name__ == '__main__':
    main()
