# Word timings for the Bible in a Year player

`audio/align/<voice>/<book>/<chapter>.json` holds the start and end (in centiseconds)
of every displayed word, measured from the recording itself by CTC forced alignment
with facebook/wav2vec2-base-960h (Apache-2.0). `local/` covers `audio/drama-supplement/`
and `corrections/` covers `audio/corrections/`.

**After changing Bible text or re-recording audio, regenerate that chapter.** Until then
the player sees the mismatch and marks whole verses only (using the recording's own cues).

    pip install "numpy<3" onnxruntime        # also needs ffmpeg and gcc
    curl -LO https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/main/onnx/model.onnx
    python3 tools/audio-align/align.py --model model.onnx --audio /tmp/audio --out audio/align \
        --only af_heart/genesis/1 am_michael/genesis/1

Delete the `quality-*.jsonl` and `status-*.json` reports it leaves in the output folder.

Checks:

    node tools/audio-align/audit-plan.js HF_CLONE     # all 365 days, all four narrators
    python3 tools/audio-align/verify.py ... --keys …  # second opinion with faster-whisper (MIT)
