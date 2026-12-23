"""Give the recipe worker its own long-lived Claude sign-in (your Claude plan, no extra cost). Run it once a year:

    python tools/sign_in.py
"""
import os, re, shutil, subprocess
from pathlib import Path

TOKEN = Path.home() / ".recipe-book" / "claude_token.txt"
claude = shutil.which("claude")

print("A browser window opens: approve it. Then a long token (sk-ant-oat...) appears here.\n")
subprocess.run([claude, "setup-token"])
input("\nSelect the whole token, copy it, then press Enter here (no need to paste it)... ")
clip = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Clipboard -Raw"], capture_output=True, text=True).stdout
m = re.search(r"sk-ant-oat[\w-]+", re.sub(r"\s+", "", clip))  # a token copied over two lines has a line break in it
if not m:
    raise SystemExit("There's no token in the clipboard. Run this again and copy the whole sk-ant-oat... text.")
r = subprocess.run([claude, "-p", "Reply with just: ok"], env={**os.environ, "CLAUDE_CODE_OAUTH_TOKEN": m[0]}, stdin=subprocess.DEVNULL, capture_output=True, text=True)
if r.returncode:
    raise SystemExit(f"That token didn't work: {(r.stdout + r.stderr).strip()[:300]}")
TOKEN.parent.mkdir(exist_ok=True)
TOKEN.write_text(m[0])
subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value ' '"])
(Path(__file__).resolve().parent.parent / "inbox" / "signed_out").unlink(missing_ok=True)
print("Done! Your laptop makes recipes again. Anything waiting gets made within 10 minutes.")
