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

store = bg.BackgroundStore(folder)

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
ck("skips hidden files, non-images, SVG and directories",
   not any(n in names for n in (".hidden.png", "notes.txt", "e.svg", "sub.png")))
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

# -- image sequences ----------------------------------------------------------
seqdir = os.path.join(folder, "Storm")
os.mkdir(seqdir)
for name in ("00001.png", "00002.png", "00010.png", "3.png", "notes.txt", "cover.png", ".00004.png", "00005.svg"):
    with open(os.path.join(seqdir, name), "wb") as f:
        f.write(PNG)
os.mkdir(os.path.join(folder, "empty"))
os.mkdir(os.path.join(seqdir, "00006.png"))          # a directory with a frame name
if have_link:
    os.symlink(outside, os.path.join(seqdir, "00007.png"))

ok, res = store.list()
fl = {f["name"]: f for f in res.get("folders", [])}
ck("a folder of numbered frames is listed as a sequence", "Storm" in fl, str(list(fl)))
ck("…with its frame count, first and last", fl.get("Storm", {}).get("frames") == 4
   and fl["Storm"]["first"] == "00001.png" and fl["Storm"]["last"] == "00010.png", str(fl.get("Storm")))
ck("a folder with no frames is not listed", "empty" not in fl)
ck("sequence folders are not listed as images", "Storm" not in [i["name"] for i in res["items"]])

ok, frames = store.frames("Storm")
ck("frames are in numeric order, gaps allowed", ok and frames == ["00001.png", "00002.png", "3.png", "00010.png"], str(frames))
ck("non-numbered, hidden, non-image, dir and symlinked frames are skipped",
   not any(n in frames for n in ("cover.png", "notes.txt", ".00004.png", "00005.svg", "00006.png", "00007.png")))
ok, (path, mime) = store.resolve_frame("Storm", "00002.png")
ck("resolves a frame", ok and os.path.realpath(path) == os.path.realpath(os.path.join(seqdir, "00002.png")) and mime == "image/png")
for folder_name, name in (("..", "secret.png"), ("Storm", "../00001.png"), ("Storm", "cover.png"),
                          ("../x", "00001.png"), (".hidden", "00001.png"), ("Storm/..", "00001.png"),
                          ("Storm", "00001.txt"), (None, "00001.png"), ("Storm", None)):
    ok, msg = store.resolve_frame(folder_name, name)
    ck(f"refuses frame {folder_name!r}/{name!r}", not ok, str(msg))
ok, msg = store.resolve_frame("Storm", "00099.png")
ck("a missing frame is 'Not found'", not ok and msg == "Not found")
ok, msg = store.frames("Nope")
ck("a missing folder is 'Not found'", not ok and msg == "Not found")
ok, msg = store.frames("../")
ck("a folder name that escapes is refused", not ok and msg == "Invalid folder")
if have_link:
    os.symlink(base, os.path.join(folder, "linkdir"))
    ok, msg = store.frames("linkdir")
    ck("a symlinked folder pointing out is refused", not ok, str(msg))

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
