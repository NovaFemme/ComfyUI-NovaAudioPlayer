"""Save as video → ComfyUI output: the store (nova_player/videos.py) and the
POST /nova_player/videos route.

The route has no authentication, so the question is the Registry reviewer's:
can a caller write outside output/nova_player/videos/, overwrite a file, or
fill the disk? Names are cleaned to a safe set and must end .mp4/.webm, a
taken name becomes "name (2)", uploads stream to a hidden temporary file that
is renamed only when complete, and uploads over the cap are refused.

The store needs nothing. The route part uses aiohttp's test client when
aiohttp is installed (it is wherever ComfyUI runs) and is skipped otherwise.

Run:  python3 dev/tests/test_videos.py
"""

import asyncio
import importlib
import importlib.util
import os
import sys
import tempfile
import types

_HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(_HERE, "..", ".."))

PASS = FAIL = 0


def ck(name, ok, detail=""):
    global PASS, FAIL
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{'   ' + detail if detail else ''}")
    if ok:
        PASS += 1
    else:
        FAIL += 1


spec = importlib.util.spec_from_file_location("nova_videos", os.path.join(ROOT, "nova_player", "videos.py"))
vid = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vid)

print("save as video — store\n")
TMP = tempfile.mkdtemp(prefix="nova_videos_test_")
folder = os.path.join(TMP, "videos")
store = vid.VideoStore(folder)

ck("clean names keep letters, spaces and brackets", vid.clean_name("My Song (live)_halo.mp4") == "My Song (live)_halo.mp4")
ck("a path is reduced to its file name", vid.clean_name("../../etc/evil.webm") == "evil.webm")
ck("Windows separators too", vid.clean_name("..\\..\\x.webm") == "x.webm")
ck("odd characters are dropped", vid.clean_name("a<b>:c|d?.mp4") == "abcd.mp4")
for bad in ("x.exe", "x", ".mp4", "", None, 5, "x.mp4.sh", "....webm"):
    ck(f"refuses {bad!r}", vid.clean_name(bad) is None)
ck("upper-case extensions are accepted (as lower case)", vid.clean_name("Clip.WEBM") == "Clip.webm")

ok, (path, temp, final) = store.target("Clip.webm")
ck("target creates the folder and points inside it", ok and os.path.isdir(folder) and os.path.dirname(path) == os.path.realpath(folder))
ck("…writes to a hidden temporary file first", os.path.basename(temp).startswith(".upload-") and temp.endswith(".part"))
with open(temp, "wb") as f:
    f.write(b"\x1a\x45\xdf\xa3 fake")
ok, msg = store.finish(temp, path)
ck("finish moves the upload into place", ok and os.path.isfile(path) and not os.path.exists(temp))
ok, (path2, temp2, final2) = store.target("Clip.webm")
ck("a taken name becomes \"name (2)\"", ok and final2 == "Clip (2).webm")
with open(path2, "wb") as f:
    f.write(b"other")
with open(temp2, "wb") as f:
    f.write(b"late")
ok, msg = store.finish(temp2, path2)
ck("finish never overwrites", not ok and open(path2, "rb").read() == b"other")
store.discard(temp2)
ck("discard removes the temporary file", not os.path.exists(temp2))
outside = os.path.join(TMP, "keep.txt")
with open(outside, "w") as f:
    f.write("keep")
store.discard(outside)
ck("discard refuses anything that is not an upload temp file", os.path.exists(outside))
os.environ["NOVA_VIDEOS_DIR"] = "/tmp/xyz_videos"
ck("NOVA_VIDEOS_DIR overrides the folder", vid.default_root() == "/tmp/xyz_videos")
del os.environ["NOVA_VIDEOS_DIR"]

# ---------------------------------------------------------------- the route
try:
    from aiohttp import web
    from aiohttp.test_utils import TestServer, TestClient
    HAVE_AIOHTTP = True
except ImportError:
    HAVE_AIOHTTP = False

if HAVE_AIOHTTP:
    print("\nsave as video — POST /nova_player/videos\n")
    RFOLDER = os.path.join(TMP, "route_videos")
    os.environ["NOVA_VIDEOS_DIR"] = RFOLDER
    os.environ.setdefault("NOVA_SEQUENCES_DIR", os.path.join(TMP, "seq"))
    os.environ.setdefault("NOVA_BACKGROUNDS_DIR", os.path.join(TMP, "bg"))
    sys.path.insert(0, os.path.join(ROOT, "dev", "stubs"))
    sys.path.insert(0, ROOT)
    routes = web.RouteTableDef()
    server_mod = types.ModuleType("server")
    server_mod.PromptServer = types.SimpleNamespace(instance=types.SimpleNamespace(routes=routes))
    sys.modules["server"] = server_mod
    pkg = types.ModuleType("nova_player")
    pkg.__path__ = [os.path.join(ROOT, "nova_player")]
    sys.modules["nova_player"] = pkg
    R = importlib.import_module("nova_player.routes")
    R.register_routes()

    async def main():
        app = web.Application()
        app.add_routes(routes)
        async with TestClient(TestServer(app)) as c:
            body = b"\x1a\x45\xdf\xa3" + os.urandom(3 * 1024 * 1024)
            r = await c.post("/nova_player/videos?name=My%20Song_halo.webm", data=body)
            j = await r.json()
            ck("saves a 3 MB upload", r.status == 200 and j.get("bytes") == len(body), str(r.status))
            saved = os.path.join(RFOLDER, "My Song_halo.webm")
            ck("…into the videos folder, byte for byte", os.path.isfile(saved) and open(saved, "rb").read() == body)
            r = await c.post("/nova_player/videos?name=My%20Song_halo.webm", data=b"again")
            j = await r.json()
            ck("the same name again is saved as (2)", r.status == 200 and j.get("name") == "My Song_halo (2).webm", str(j))
            r = await c.post("/nova_player/videos?name=..%2F..%2Fescape.webm", data=b"x")
            j = await r.json()
            ck("a path in the name stays inside the folder", r.status == 200 and os.path.isfile(os.path.join(RFOLDER, "escape.webm"))
               and not os.path.exists(os.path.join(TMP, "escape.webm")), str(j))
            r = await c.post("/nova_player/videos?name=evil.sh", data=b"x")
            ck("a wrong extension is refused (400)", r.status == 400)
            r = await c.post("/nova_player/videos", data=b"x")
            ck("no name is refused (400)", r.status == 400)
            r = await c.post("/nova_player/videos?name=empty.webm", data=b"")
            ck("an empty upload is refused", r.status == 400 and not os.path.exists(os.path.join(RFOLDER, "empty.webm")))
            old = R.VIDEO_MAX_BYTES
            R.VIDEO_MAX_BYTES = 1024
            r = await c.post("/nova_player/videos?name=big.webm", data=b"y" * 5000)
            R.VIDEO_MAX_BYTES = old
            ck("an upload over the cap is refused", r.status == 400 and not os.path.exists(os.path.join(RFOLDER, "big.webm")))
            leftovers = [f for f in os.listdir(RFOLDER) if f.startswith(".upload-")]
            ck("no temporary files are left behind", not leftovers, str(leftovers))

    asyncio.run(main())
else:
    print("\n  (aiohttp not installed — route checks skipped)")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
