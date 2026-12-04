"""Pull everything Claude needs to write a recipe from an Instagram reel.

    python tools/reel.py <reel url>

Writes inbox/<id>/: caption.txt, transcript.txt, sheet1.jpg.. (frame contact
sheets, one frame every 4 s). Needs yt-dlp + ffmpeg on PATH and faster-whisper.
"""
import json, re, subprocess, sys, wave
from pathlib import Path

url = sys.argv[1].split("?")[0]
rid = re.search(r"/(?:reel|p)/([\w-]+)", url).group(1)
out = Path(__file__).resolve().parent.parent / "inbox" / rid
out.mkdir(parents=True, exist_ok=True)

subprocess.run(["yt-dlp", "--no-progress", "--write-info-json", "-o", str(out / "reel.%(ext)s"), url], check=True)
info = json.loads((out / "reel.info.json").read_text(encoding="utf-8"))
(out / "caption.txt").write_text(f"creator: @{info.get('channel') or info.get('uploader_id')}\nurl: {url}\n\n{info.get('description', '')}", encoding="utf-8")

video = next(out.glob("reel.mp4"))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-vn", "-ac", "1", "-ar", "16000", out / "audio.wav"], check=True)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-vf", "fps=1/4,scale=360:-1,tile=4x3", out / "sheet%d.jpg"], check=True)

import numpy as np
from faster_whisper import WhisperModel
with wave.open(str(out / "audio.wav")) as w:  # read it ourselves: faster-whisper's PyAV path breaks on newer av
    audio = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
segments, _ = WhisperModel("small", device="cpu", compute_type="int8").transcribe(audio, vad_filter=True)
(out / "transcript.txt").write_text("\n".join(f"[{s.start:5.0f}s] {s.text.strip()}" for s in segments), encoding="utf-8")
print(f"done: {out}")
