#!/usr/bin/env python3
"""A stand-in Lodestar server for screenshots: replies from fixtures/, made from a fresh
server filled with public Deezer albums. Any sign-in works; streams are a soft tone."""
import io, json, math, os, re, struct, sys, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")

def tone():
    # A soft chord across the range with a slow pulse, so the player's visualiser has
    # something to show in screenshots.
    rate, secs = 22050, 90
    parts = [(110, 0.30), (220, 0.22), (440, 0.16), (880, 0.10), (1760, 0.07), (3520, 0.05), (7040, 0.03)]
    buf = io.BytesIO()
    frames = bytearray()
    for i in range(rate * secs):
        t = i / rate
        pulse = 0.55 + 0.45 * math.sin(2 * math.pi * 2 * t)
        v = sum(a * math.sin(2 * math.pi * f * t) for f, a in parts) * pulse
        frames += struct.pack("<h", int(max(-1.0, min(1.0, v)) * 22000))
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(bytes(frames))
    return buf.getvalue()

TONE = tone()

def fixture(name):
    path = os.path.join(HERE, re.sub(r"[^A-Za-z0-9:._-]", "-", name) + ".json")
    return open(path, "rb").read() if os.path.exists(path) else None

class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, kind="application/json", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD": self.wfile.write(body)

    def do_GET(self):
        url = urlsplit(self.path); p = url.path
        sys.stderr.write(f"GET {self.path}\n")
        if re.match(r"^/api/(tracks/[^/]+/stream|preview/.+)$", p):
            return self.send(200, TONE, "audio/wav")
        if p == "/api/app/latest":
            return self.send(200, b'{"versionCode":99,"versionName":"0.2.0","size":10399851,"at":1796687329000}')
        name = None
        if p == "/api/search": name = "search-" + parse_qs(url.query).get("q", [""])[0].lower().strip()
        elif p.startswith("/api/albums/"): name = "album-" + p.split("/")[3]
        elif p.startswith("/api/artists/"): name = "artist-" + p.split("/")[3]
        else: name = p[len("/api/"):]
        body = fixture(name)
        if body is None and p == "/api/search": body = b'{"tracks":[],"albums":[],"artists":[]}'
        if body is None and p.startswith("/api/albums/"): body = fixture("album-dz:6575789")
        return self.send(200, body) if body is not None else self.send(404, b'{"error":"Not found"}')

    def do_HEAD(self): self.do_GET()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length: self.rfile.read(length)
        sys.stderr.write(f"{self.command} {self.path}\n")
        if self.path == "/api/session":
            return self.send(200, fixture("session"), extra={"Set-Cookie": "lodestar_session=sample; Path=/; HttpOnly"})
        if self.path == "/api/preferences": return self.send(200, fixture("preferences"))
        return self.send(200, b'{"ok":true}')

    do_DELETE = do_POST
    do_PATCH = do_POST
    def log_message(self, *a): pass

if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(sys.argv[1]) if len(sys.argv) > 1 else 8099), Handler).serve_forever()
