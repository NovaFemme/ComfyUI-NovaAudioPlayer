"""Background images: the folder reader (nova_player/backgrounds.py).

The folder is one users drop files into by hand, and the file route serves
whatever name the browser asks for, so the reader is tested for what that
invites: names that try to leave the folder (separators, .., symlinks out),
hidden files, non-images, oversize files. It must never write anything except
creating the folder itself.

Dependency-free: the module imports nothing from ComfyUI.

Run:  python3 dev/tests/test_backgrounds.py
"""

import importlib.util
import os
import sys
import tempfile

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


spec = importlib.util.spec_from_file_location(
    "nova_backgrounds", os.path.join(ROOT, "nova_player", "backgrounds.py"))
bg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bg)

print("background images — folder reader\n")

PNG = (b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06"
       b"\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xcf\xc0\xf0\x1f\x00"
       b"\x05\x00\x01\xff\x89\x99=\x1d\x00\x00\x00\x00IEND\xaeB`\x82")

base = tempfile.mkdtemp(prefix="nova_bg_test_")
folder = os.path.join(base, "backgrounds")
outside = os.path.join(base, "secret.png")
with open(outside, "wb") as f:
    f.write(PNG)

seqroot = os.path.join(base, "sequences")
store = bg.BackgroundStore(folder, seqroot, samples="")     # no shipped samples: an exact listing

# -- root --------------------------------------------------------------------
root = bg.default_root()
ck("default root ends in nova_player/backgrounds (or the package fallback)",
   root.replace("\\", "/").endswith(("nova_player/backgrounds", "/backgrounds")), root)
os.environ["NOVA_BACKGROUNDS_DIR"] = "/tmp/xyz_bg"
ck("NOVA_BACKGROUNDS_DIR overrides the root", bg.default_root() == "/tmp/xyz_bg")
del os.environ["NOVA_BACKGROUNDS_DIR"]

# -- listing -----------------------------------------------------------------
ok, res = store.list()
ck("listing a missing folder creates it", ok and os.path.isdir(folder))
ck("…and returns it empty with its path", ok and res["items"] == [] and res["folder"] == folder)
ck("…and creates the sequences folder too, and returns its path", os.path.isdir(seqroot) and res["seqFolder"] == seqroot)

for name in ("Sunset.png", "b.JPG", "c.webp", "d.gif", ".hidden.png", "notes.txt", "e.svg"):
    with open(os.path.join(folder, name), "wb") as f:
        f.write(PNG)
os.mkdir(os.path.join(folder, "sub.png"))           # a directory with an image name
try:
    os.symlink(outside, os.path.join(folder, "link.png"))
    have_link = True
except OSError:
    have_link = False

ok, res = store.list()
names = [i["name"] for i in res["items"]]
ck("lists the images, sorted case-insensitively", names == ["b.JPG", "c.webp", "d.gif", "Sunset.png"], str(names))
ck("skips hidden files, non-images and SVG",
   not any(n in names for n in (".hidden.png", "notes.txt", "e.svg", "sub.png")))
ck("a folder named like an image is not an image", "sub.png" not in names)
if have_link:
    ck("skips a symlink that points outside the folder", "link.png" not in names)
ck("reports sizes", all(i["bytes"] == len(PNG) for i in res["items"]))

# -- resolve -----------------------------------------------------------------
ok, (path, mime) = store.resolve("Sunset.png")
ck("resolves a listed image to its path", ok and os.path.realpath(path) == os.path.realpath(os.path.join(folder, "Sunset.png")))
ck("…with the right type", mime == "image/png")
ok, val = store.resolve("b.JPG")
ck("upper-case extension is accepted, type image/jpeg", ok and val[1] == "image/jpeg")

for bad in ("../secret.png", "..", "a/b.png", "a\\b.png", ".hidden.png", "notes.txt",
            "", None, 7, "x" * 300 + ".png", "nul\x00.png", "/etc/passwd", "sub.png/../c.webp"):
    ok, msg = store.resolve(bad)
    ck(f"refuses {bad!r:.40}", not ok, str(msg))
ok, msg = store.resolve("missing.png")
ck("a valid name with no file is 'Not found'", not ok and msg == "Not found")
if have_link:
    ok, msg = store.resolve("link.png")
    ck("a symlink out of the folder is refused", not ok, str(msg))

# -- size cap ----------------------------------------------------------------
old = bg.MAX_FILE_BYTES
bg.MAX_FILE_BYTES = 10
ok, res = store.list()
ck("files over the size cap are not listed", res["items"] == [])
ok, msg = store.resolve("Sunset.png")
ck("…nor served", not ok and msg == "File too large")
bg.MAX_FILE_BYTES = old

# -- read-only ---------------------------------------------------------------
before = sorted(os.listdir(folder))
store.list(); store.resolve("Sunset.png"); store.resolve("../secret.png")
ck("reading never changes the folder", sorted(os.listdir(folder)) == before)
ck("the file outside is untouched", open(outside, "rb").read() == PNG)

# -- pictures in sub-folders -----------------------------------------------------
grp = os.path.join(folder, "Stage Shots")
os.mkdir(grp)
for name in ("a.png", "B.jpg", ".h.png", "x.txt"):
    with open(os.path.join(grp, name), "wb") as f:
        f.write(PNG)
os.makedirs(os.path.join(grp, "deeper"))
with open(os.path.join(grp, "deeper", "z.png"), "wb") as f:
    f.write(PNG)
os.makedirs(os.path.join(folder, ".hiddenset"))
with open(os.path.join(folder, ".hiddenset", "y.png"), "wb") as f:
    f.write(PNG)
ok, res = store.list()
names = [i["name"] for i in res["items"]]
ck("pictures in a sub-folder are listed as folder/file", "Stage Shots/a.png" in names and "Stage Shots/B.jpg" in names, str(names))
ck("…with their group", next(i for i in res["items"] if i["name"] == "Stage Shots/a.png")["group"] == "Stage Shots")
ck("…after the pictures at the top", names.index("Sunset.png") < names.index("Stage Shots/a.png"))
ck("only one level down; hidden folders and files skipped",
   not any(n.endswith(("z.png", "y.png", ".h.png", "x.txt")) for n in names), str(names))
ok, (path, mime) = store.resolve("Stage Shots/B.jpg")
ck("resolves a grouped picture", ok and os.path.realpath(path) == os.path.realpath(os.path.join(grp, "B.jpg")) and mime == "image/jpeg")
for bad in ("Stage Shots/deeper/z.png", "Stage Shots/../Sunset.png", "../backgrounds/Sunset.png", ".hiddenset/y.png",
            "Stage Shots/", "/Stage Shots/a.png", "Stage Shots/.h.png", "Stage Shots\\a.png"):
    ok, msg = store.resolve(bad)
    ck(f"refuses {bad!r:.40}", not ok, str(msg))
if have_link:
    os.symlink(base, os.path.join(folder, "linkset"))
    ok, res = store.list()
    ck("a symlinked sub-folder pointing out is not listed", not any(i["name"].startswith("linkset/") for i in res["items"]))
    ok, msg = store.resolve("linkset/secret.png")
    ck("…nor served", not ok, str(msg))

# -- image sequences (sub-folders of the sequences folder) ----------------------
seqdir = os.path.join(seqroot, "Storm")
os.mkdir(seqdir)
for name in ("00001.png", "00002.png", "00010.png", "3.png", "notes.txt", "cover.png", ".00004.png", "00005.svg"):
    with open(os.path.join(seqdir, name), "wb") as f:
        f.write(PNG)
os.mkdir(os.path.join(seqroot, "empty"))
os.mkdir(os.path.join(seqdir, "00006.png"))          # a directory with a frame name
if have_link:
    os.symlink(outside, os.path.join(seqdir, "00007.png"))
named = os.path.join(seqroot, "sample")
os.mkdir(named)
for name in ("sample_10.png", "sample_02.png", "sample_01.png", "sample_1x.png"):
    with open(os.path.join(named, name), "wb") as f:
        f.write(PNG)
rec = os.path.join(seqroot, "halo")                   # recorded setting sequences live here too
os.mkdir(rec)
with open(os.path.join(rec, "Spin.json"), "w") as f:
    f.write("{}")

ok, res = store.list()
fl = {f["name"]: f for f in res.get("folders", [])}
ck("a folder of numbered frames is listed as a sequence", "Storm" in fl, str(list(fl)))
ck("…with its frame count, first and last", fl.get("Storm", {}).get("frames") == 4
   and fl["Storm"]["first"] == "00001.png" and fl["Storm"]["last"] == "00010.png", str(fl.get("Storm")))
ck("frames named name_01.png count too", fl.get("sample", {}).get("frames") == 3, str(fl.get("sample")))
ck("a folder with no frames is not listed", "empty" not in fl)
ck("recorded-sequence folders (JSON only) are not listed", "halo" not in fl)
ck("sub-folders of backgrounds are not sequences", "Stage Shots" not in fl)

ok, frames = store.frames("Storm")
ck("frames are in numeric order, gaps allowed", ok and frames == ["00001.png", "00002.png", "3.png", "00010.png"], str(frames))
ck("non-numbered, hidden, non-image, dir and symlinked frames are skipped",
   not any(n in frames for n in ("cover.png", "notes.txt", ".00004.png", "00005.svg", "00006.png", "00007.png")))
ok, frames = store.frames("sample")
ck("prefixed frames in numeric order (01, 02, 10)", frames == ["sample_01.png", "sample_02.png", "sample_10.png"], str(frames))
ok, (path, mime) = store.resolve_frame("Storm", "00002.png")
ck("resolves a frame", ok and os.path.realpath(path) == os.path.realpath(os.path.join(seqdir, "00002.png")) and mime == "image/png")
ok, val = store.resolve_frame("sample", "sample_02.png")
ck("resolves a prefixed frame", ok)
for folder_name, name in (("..", "secret.png"), ("Storm", "../00001.png"), ("Storm", "cover.png"),
                          ("../x", "00001.png"), (".hidden", "00001.png"), ("Storm/..", "00001.png"),
                          ("Storm", "00001.txt"), (None, "00001.png"), ("Storm", None), ("Storm", ".00004.png")):
    ok, msg = store.resolve_frame(folder_name, name)
    ck(f"refuses frame {folder_name!r}/{name!r}", not ok, str(msg))
ok, msg = store.resolve_frame("Storm", "00099.png")
ck("a missing frame is 'Not found'", not ok and msg == "Not found")
ok, msg = store.frames("Nope")
ck("a missing folder is 'Not found'", not ok and msg == "Not found")
ok, msg = store.frames("../")
ck("a folder name that escapes is refused", not ok and msg == "Invalid folder")
if have_link:
    os.symlink(base, os.path.join(seqroot, "linkdir"))
    ok, msg = store.frames("linkdir")
    ck("a symlinked folder pointing out is refused", not ok, str(msg))

# -- old workflows: a sequence still inside backgrounds/ ---------------------------
old = os.path.join(folder, "OldClip")
os.mkdir(old)
for name in ("00001.png", "00002.png"):
    with open(os.path.join(old, name), "wb") as f:
        f.write(PNG)
ok, frames = store.frames("OldClip")
ck("a sequence left in backgrounds/ still plays", ok and frames == ["00001.png", "00002.png"], str(frames))
ok, res = store.list()
ck("…but is not offered as a sequence", "OldClip" not in [f["name"] for f in res["folders"]])

# -- shipped samples ------------------------------------------------------------
pkg = bg.PACKAGE_SAMPLES
ck("the pack ships backgrounds/sample/default_sample.png", os.path.isfile(os.path.join(pkg, "backgrounds", "sample", "default_sample.png")))
ck("…and sequences/sample with 12 frames", len(bg.BackgroundStore._frame_names(os.path.join(pkg, "sequences", "sample"))) == 12)
fresh = tempfile.mkdtemp(prefix="nova_bg_fresh_")
s2 = bg.BackgroundStore(os.path.join(fresh, "backgrounds"), os.path.join(fresh, "sequences"))
ok, res = s2.list()
ck("a fresh install lists the sample picture", [i["name"] for i in res["items"]] == ["sample/default_sample.png"]
   and res["items"][0].get("sample") is True, str(res["items"]))
ck("…and the sample sequence (12 frames)", [(f["name"], f["frames"], f.get("sample")) for f in res["folders"]] == [("sample", 12, True)], str(res["folders"]))
ok, val = s2.resolve("sample/default_sample.png")
ck("…served from the package", ok and val[0].startswith(os.path.realpath(pkg)))
ok, val = s2.resolve_frame("sample", "sample_07.png")
ck("…frames too", ok and val[0].startswith(os.path.realpath(pkg)))
ck("nothing is copied into the user's folders", os.listdir(os.path.join(fresh, "backgrounds")) == [] and os.listdir(os.path.join(fresh, "sequences")) == [])
mine = os.path.join(fresh, "sequences", "sample")
os.mkdir(mine)
for name in ("00001.png", "00002.png"):
    with open(os.path.join(mine, name), "wb") as f:
        f.write(PNG)
ok, res = s2.list()
ck("a user folder with the sample's name takes priority", [(f["name"], f["frames"], f.get("sample")) for f in res["folders"]] == [("sample", 2, None)], str(res["folders"]))
ok, frames = s2.frames("sample")
ck("…and is what plays", frames == ["00001.png", "00002.png"])

# -- the ComfyUI routes (aiohttp), when installed ---------------------------------
try:
    import asyncio, types
    from aiohttp import web
    from aiohttp.test_utils import TestServer, TestClient
    HAVE_AIOHTTP = True
except ImportError:
    HAVE_AIOHTTP = False
if HAVE_AIOHTTP:
    rbase = tempfile.mkdtemp(prefix="nova_bg_routes_")
    os.environ["NOVA_BACKGROUNDS_DIR"] = os.path.join(rbase, "backgrounds")
    os.environ["NOVA_SEQUENCES_DIR"] = os.path.join(rbase, "sequences")
    os.environ.setdefault("NOVA_VIDEOS_DIR", os.path.join(rbase, "videos"))
    os.makedirs(os.path.join(rbase, "backgrounds", "My Set"))
    with open(os.path.join(rbase, "backgrounds", "My Set", "pic.png"), "wb") as f:
        f.write(PNG)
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
            r = await c.get("/nova_player/backgrounds")
            j = await r.json()
            ck("route: the listing names both folders", j.get("folder") == os.environ["NOVA_BACKGROUNDS_DIR"]
               and j.get("seqFolder") == os.environ["NOVA_SEQUENCES_DIR"], str({k: j.get(k) for k in ("folder", "seqFolder")}))
            names = [i["name"] for i in j.get("items", [])]
            ck("route: a grouped picture and the sample are listed", "My Set/pic.png" in names and "sample/default_sample.png" in names, str(names))
            r = await c.get("/nova_player/backgrounds/file/My%20Set/pic.png")
            ck("route: serves a picture in a sub-folder", r.status == 200 and await r.read() == PNG, str(r.status))
            r = await c.get("/nova_player/backgrounds/file/sample/default_sample.png")
            ck("route: serves the sample picture", r.status == 200 and r.headers.get("Content-Type") == "image/png", str(r.status))
            r = await c.get("/nova_player/backgrounds/seq/sample")
            j = await r.json()
            ck("route: the sample sequence's frames", len(j.get("frames", [])) == 12 and j["frames"][0] == "sample_01.png", str(j)[:120])
            r = await c.get("/nova_player/backgrounds/seq/sample/sample_12.png")
            ck("route: serves a sample frame", r.status == 200)
            for bad in ("/nova_player/backgrounds/file/..%2Fx.png", "/nova_player/backgrounds/file/My%20Set/..%2F..%2Fx.png",
                        "/nova_player/backgrounds/file/.h/pic.png"):
                r = await c.get(bad)
                ck(f"route: refuses {bad[len('/nova_player/backgrounds/file/'):]}", r.status in (400, 404), str(r.status))

    asyncio.run(main())
else:
    print("\n  (aiohttp not installed — route checks skipped)")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
