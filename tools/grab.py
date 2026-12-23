"""Pull everything Claude needs to write a recipe from any link: a reel, a TikTok, a YouTube video, a website.

    python -P tools/grab.py <url>

Writes inbox/<id>/: source.json (id, url), page.txt (website text + recipe data) and, for a video,
caption.txt, transcript.txt, sheet1.jpg.. (frame contact sheets). Needs yt-dlp + ffmpeg on PATH and faster-whisper.
"""
import gzip, hashlib, html, json, re, subprocess, sys, wave
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

INBOX = Path(__file__).resolve().parent.parent / "inbox"
VIDEO = re.compile(r"(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|x\.com|twitter\.com|vimeo\.com|pinterest\.[a-z.]+|pin\.it|threads\.(net|com)|reddit\.com)$")
NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def get(url):
    """-> (final url after redirects, bytes). Sites disagree on which visitors they like, so try two."""
    for ua in ("curl/8.10.1", "Mozilla/5.0"):
        try:
            with urlopen(Request(url, headers={"User-Agent": ua, "Accept": "*/*", "Accept-Language": "en"}), timeout=30) as r:
                raw = r.read(8_000_000)
                return r.url, gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw
        except OSError as e:
            err = e
    raise err


def canonical(url):
    """The address without tracking bits, so the same recipe sent twice is recognised."""
    u = urlsplit(url)
    host = u.netloc.lower().removeprefix("www.").removeprefix("m.")
    if host == "instagram.com" and (m := re.search(r"/(?:reel|reels|p|tv)/([\w-]+)", u.path)):
        return f"https://www.instagram.com/reel/{m[1]}/", m[1]
    if host == "youtu.be" or host == "youtube.com":
        vid = parse_qs(u.query).get("v", [u.path.rstrip("/").split("/")[-1]])[0]
        return f"https://www.youtube.com/watch?v={vid}", f"yt-{re.sub(r'[^\w-]', '', vid)}"
    clean = f"https://{u.netloc.lower()}{u.path}"
    return clean, f"{re.sub(r'[^a-z0-9]+', '-', host)}-{hashlib.sha1(clean.encode()).hexdigest()[:8]}"


class Text(HTMLParser):
    """Visible text of a page, one line per block."""
    SKIP = {"script", "style", "noscript", "svg", "nav", "footer", "form", "iframe"}

    def __init__(self):
        super().__init__()
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        self.skip += tag in self.SKIP
        if tag in ("p", "li", "br", "div", "h1", "h2", "h3", "h4", "tr"):
            self.out.append("\n")

    def handle_endtag(self, tag):
        self.skip = max(0, self.skip - (tag in self.SKIP))

    def handle_data(self, d):
        if not self.skip:
            self.out.append(d)


def recipes_in(node):
    """Recipe objects anywhere in a page's JSON-LD (most food sites have one)."""
    if isinstance(node, list):
        return [r for n in node for r in recipes_in(n)]
    if not isinstance(node, dict):
        return []
    if "Recipe" in str(node.get("@type")):
        return [node]
    return [r for v in node.values() if isinstance(v, (dict, list)) for r in recipes_in(v)]


def read_page(raw):
    """-> (what Claude should read, found real recipe data?)"""
    h = raw.decode("utf-8", "replace")
    metas = re.findall(r'<meta[^>]+(?:property|name)="(og:title|og:description|description|og:site_name|author)"[^>]+content="([^"]*)"', h)
    found = []
    for block in re.findall(r"<script[^>]*ld\+json[^>]*>(.*?)</script>", h, re.S | re.I):
        try:
            found += recipes_in(json.loads(block, strict=False))
        except ValueError:
            pass
    keep = ("name", "author", "description", "recipeYield", "prepTime", "cookTime", "totalTime", "recipeIngredient", "recipeInstructions", "nutrition")
    data = [{k: r[k] for k in keep if k in r} for r in found]
    p = Text()
    p.feed(h)
    body = re.sub(r"\n\s*\n+", "\n", re.sub(r"[ \t]+", " ", "".join(p.out))).strip()
    parts = [f"{k}: {html.unescape(v)}" for k, v in metas]
    if data:
        parts.append("RECIPE DATA:\n" + json.dumps(data, ensure_ascii=False, indent=1))
    parts.append("PAGE TEXT:\n" + body[:15000 if data else 40000])
    return "\n\n".join(parts), bool(data)


def run(*cmd):
    subprocess.run([str(c) for c in cmd], check=True, creationflags=NO_WINDOW, timeout=900)


def video(url, out):
    try:
        run("yt-dlp", "--no-progress", "--no-playlist", "--write-info-json", "--js-runtimes", "node", "-S", "res:720,ext:mp4", "--merge-output-format", "mp4",
            "--match-filter", "!is_live & duration<?3600", "-o", out / "video.%(ext)s", url)
    finally:  # the description often has the whole recipe, so keep it even when the video itself won't download
        info = json.loads((out / "video.info.json").read_text(encoding="utf-8")) if (out / "video.info.json").exists() else {}
        if info:
            (out / "caption.txt").write_text(f"creator: {info.get('uploader_id') if '@' in str(info.get('uploader_id')) else info.get('channel') or info.get('uploader')}\nname: {info.get('uploader')}\nurl: {url}\n"
                                             f"title: {info.get('title', '')}\n\n{info.get('description', '')}", encoding="utf-8")
    file = next(p for p in out.glob("video.*") if p.suffix in (".mp4", ".mkv", ".webm", ".mov"))
    every = max(4, (info.get("duration") or 60) / 60)  # 5 contact sheets at most, however long it is
    run("ffmpeg", "-v", "error", "-y", "-i", file, "-vf", f"fps=1/{every:.2f},scale=360:-2,tile=4x3", out / "sheet%d.jpg")
    try:
        run("ffmpeg", "-v", "error", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", out / "audio.wav")
    except subprocess.CalledProcessError:
        return  # a silent video: the caption and frames are all there is
    import numpy as np
    from faster_whisper import WhisperModel
    with wave.open(str(out / "audio.wav")) as w:  # read it ourselves: faster-whisper's PyAV path breaks on newer av
        audio = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    segments, _ = WhisperModel("small", device="cpu", compute_type="int8").transcribe(audio, vad_filter=True)
    (out / "transcript.txt").write_text("\n".join(f"[{s.start:5.0f}s] {s.text.strip()}" for s in segments), encoding="utf-8")


def grab(url):
    raw = b""
    try:
        final, raw = get(url)  # follows share links: instagram.com/share/…, vm.tiktok.com/…, pin.it/…
        if "/login" in final or "consent." in final:
            final = url
    except OSError:
        final = url  # yt-dlp may still get in
    clean, rid = canonical(final)
    out = INBOX / rid
    out.mkdir(parents=True, exist_ok=True)
    (out / "source.json").write_text(json.dumps({"id": rid, "url": clean}), encoding="utf-8")
    page, has_recipe = read_page(raw) if raw else ("", False)
    if page:
        (out / "page.txt").write_text(f"url: {clean}\n\n{page}", encoding="utf-8")
    if VIDEO.search(urlsplit(clean).netloc) and not has_recipe:
        try:
            video(clean, out)
        except (subprocess.SubprocessError, OSError, StopIteration) as e:
            print(f"no video: {e}", file=sys.stderr)  # a photo post: its caption is in page.txt
            img = re.search(rb'property="og:image" content="([^"]+)"', raw)
            if img:
                (out / "sheet1.jpg").write_bytes(get(html.unescape(img[1].decode()))[1])
            elif not (out / "caption.txt").exists():
                raise
    elif not page:
        raise SystemExit("couldn't open that page")
    return rid


if __name__ == "__main__":
    print(grab(sys.argv[1]))
