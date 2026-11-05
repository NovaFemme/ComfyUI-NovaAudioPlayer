"""
Background images and image sequences for decorative renderers.

Decorative views (Halo, Ribbon) can show a picture, or a folder of frames
played with the song, behind themselves, with effects that react to the
music. The user drops files into two folders and picks from dropdowns in the
settings drawer. See web/core/backdrop.js.

WHERE THE FILES LIVE

    <ComfyUI>/user/nova_player/backgrounds/<image>             a picture
    <ComfyUI>/user/nova_player/backgrounds/<folder>/<image>    a picture, grouped
    <ComfyUI>/user/nova_player/sequences/<folder>/<frames>     an image sequence

ComfyUI's `user` folder, for the same reason as recorded sequences: a reinstall
replaces the package directory, and `user` is what people already back up.
Falls back to `output`, then the package. NOVA_BACKGROUNDS_DIR and
NOVA_SEQUENCES_DIR override. One set of folders shared by every renderer: a
picture is not tied to a view.

Pictures may sit in the backgrounds folder itself or one level down in a
sub-folder (a way to keep sets apart); a grouped picture is named
"<folder>/<image>". Image sequences are sub-folders of the sequences folder.
That folder is shared with recorded setting sequences
(sequences/<renderer id>/<name>.json, see sequences.py): those folders hold no
images and are never listed here.

SAMPLES

The pack ships nova_player/samples/backgrounds/sample/ (one picture) and
nova_player/samples/sequences/sample/ (12 frames). They are listed and served
from the package, read-only, so they are there on a fresh install without
anything being copied. A user folder with the same name takes priority.

IMAGE SEQUENCES

A folder of numbered frames plays as an animation behind the view:

    sequences/<name>/00001.png, 00002.png, ... 01000.png
    sequences/<name>/sample_01.png, sample_02.png, ...

A frame is an image whose file name ends in a number (with any prefix). Frames
are ordered by that number, not by text, so 1.png, 2.png ... 10.png works as
well as zero-padded names; gaps are skipped. Files whose name does not end in
a number are ignored. Folders with no frames are not listed.

Before 5 Nov 2026 sequences were sub-folders of the backgrounds folder. Such a
folder still plays when a saved workflow names it, but is not offered in the
list: move it to the sequences folder.

SAFETY

A requested name must be a plain file name (no separators, not hidden), or
for a grouped picture one plain folder name and one plain file name; it must
carry an allowed image extension and resolve inside its folder. Anything else
is refused before the filesystem is touched. This module never writes,
renames or deletes anything; listing creates the two user folders if they are
missing, so the paths the drawer shows always exist for the user to open.
"""

import logging
import os
import re
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("NovaAudioPlayer")

MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
}
MAX_FILE_BYTES = 64 * 1024 * 1024     # a wallpaper, not a photo archive
MAX_LISTED = 2000
MAX_FRAMES = 100000                   # frames per sequence folder
# A frame: any prefix, then a number, then the extension ("00001.png",
# "sample_01.png", "frame-12.jpg").
FRAME_RE = re.compile(r"^(?!\.)(.{0,200}?)(\d{1,9})\.([A-Za-z0-9]+)$")
PACKAGE_SAMPLES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples")


def default_root() -> str:
    override = os.environ.get("NOVA_BACKGROUNDS_DIR")
    if override:
        return override
    try:
        import folder_paths  # only inside ComfyUI (stubbed by the devserver)
        for getter in ("get_user_directory", "get_output_directory"):
            try:
                base = getattr(folder_paths, getter)()
                if base and os.path.isdir(base):
                    return os.path.join(base, "nova_player", "backgrounds")
            except Exception:
                continue
    except ImportError:
        pass
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(os.path.dirname(here), "backgrounds")


def default_sequence_root() -> str:
    """Image sequences share the recorded-sequences folder (sequences.py)."""
    try:
        from .sequences import default_root as seq_root
    except ImportError:            # loaded on its own (the tests)
        override = os.environ.get("NOVA_SEQUENCES_DIR")
        if override:
            return override
        return os.path.join(os.path.dirname(default_root()), "sequences")
    return seq_root()


def mime_for(name: str) -> Optional[str]:
    return MIME.get(os.path.splitext(name)[1].lower())


def _plain(name: Any) -> bool:
    """One path part: not empty, not hidden, no separators."""
    return (isinstance(name, str) and 0 < len(name) <= 255 and name == os.path.basename(name)
            and "/" not in name and "\\" not in name and not name.startswith(".")
            and "\x00" not in name and name not in (".", ".."))


def _inside(root: str, *parts: str) -> Optional[str]:
    """root/parts resolved, or None if it leaves root (a symlink out)."""
    base = os.path.realpath(root)
    path = os.path.realpath(os.path.join(base, *parts))
    want = os.path.realpath(os.path.join(base, *parts[:-1])) if len(parts) > 1 else base
    if os.path.dirname(path) != want or not (path + os.sep).startswith(base + os.sep):
        return None
    return path


class BackgroundStore:
    """
    root      the backgrounds folder (pictures)
    seq_root  the sequences folder (image sequences); default: next to root
              when root is given, else the recorded-sequences folder
    samples   the shipped samples folder ("" = none)
    """

    def __init__(self, root: Optional[str] = None, seq_root: Optional[str] = None,
                 samples: Optional[str] = None):
        self._root = root
        self._seq_root = seq_root
        self._samples = PACKAGE_SAMPLES if samples is None else samples

    @property
    def folder(self) -> str:
        return self._root or default_root()

    @property
    def seq_folder(self) -> str:
        if self._seq_root:
            return self._seq_root
        if self._root:
            return os.path.join(os.path.dirname(os.path.normpath(self._root)), "sequences")
        return default_sequence_root()

    def _image_roots(self) -> List[str]:
        roots = [self.folder]
        if self._samples:
            roots.append(os.path.join(self._samples, "backgrounds"))
        return roots

    def _seq_roots(self, legacy: bool = False) -> List[str]:
        roots = [self.seq_folder]
        if self._samples:
            roots.append(os.path.join(self._samples, "sequences"))
        if legacy:
            roots.append(self.folder)        # sequences used to live in backgrounds/
        return roots

    # -- pictures ---------------------------------------------------------------

    @staticmethod
    def _split_image(name: Any) -> Optional[List[str]]:
        """["file"] or ["folder", "file"] for a usable picture name, else None."""
        if not isinstance(name, str) or not name or len(name) > 511:
            return None
        parts = name.split("/")
        if len(parts) > 2 or not all(_plain(x) for x in parts):
            return None
        if not mime_for(parts[-1]):
            return None
        return parts

    def path_for(self, name: Any) -> Optional[str]:
        """The file for a picture name, or None if the name is unusable or escapes.
        The user's folder first, then the shipped samples."""
        parts = self._split_image(name)
        if not parts:
            return None
        first = None
        for root in self._image_roots():
            path = _inside(root, *parts)
            if path is None:
                if first is None:
                    return None        # the name escapes the user's folder: refuse outright
                continue
            if first is None:
                first = path
            if os.path.isfile(path):
                return path
        return first

    # -- sequences ----------------------------------------------------------------

    def folder_for(self, name: Any) -> Optional[str]:
        """The sequence folder for a name, or None if unusable or escapes.
        The sequences folder, then the shipped samples, then (old workflows)
        the backgrounds folder."""
        if not _plain(name):
            return None
        first = None
        for root in self._seq_roots(legacy=True):
            path = _inside(root, name)
            if path is None:
                if first is None:
                    return None
                continue
            if first is None:
                first = path
            if os.path.isdir(path):
                return path
        return first

    @staticmethod
    def _frame_names(path: str) -> List[str]:
        """Frames in a folder: by prefix, then by number."""
        found = []
        try:
            with os.scandir(path) as it:
                for entry in it:
                    m = FRAME_RE.match(entry.name)
                    if not m or not mime_for(entry.name):
                        continue
                    try:
                        if not entry.is_file(follow_symlinks=False):
                            continue
                    except OSError:
                        continue
                    found.append((m.group(1).lower(), int(m.group(2)), entry.name))
                    if len(found) >= MAX_FRAMES:
                        break
        except OSError:
            return []
        found.sort()
        return [n for _, _, n in found]

    def frames(self, name: Any) -> Tuple[bool, Any]:
        """(True, [frame names]) or (False, message)."""
        path = self.folder_for(name)
        if not path:
            return False, "Invalid folder"
        if not os.path.isdir(path):
            return False, "Not found"
        return True, self._frame_names(path)

    def resolve_frame(self, folder: Any, name: Any) -> Tuple[bool, Any]:
        """(True, (path, mime)) or (False, message)."""
        base = self.folder_for(folder)
        if not base:
            return False, "Invalid folder"
        if not _plain(name) or not FRAME_RE.match(name) or not mime_for(name):
            return False, "Invalid name"
        path = os.path.realpath(os.path.join(base, name))
        if os.path.dirname(path) != os.path.realpath(base):
            return False, "Invalid name"
        if not os.path.isfile(path):
            return False, "Not found"
        try:
            if os.path.getsize(path) > MAX_FILE_BYTES:
                return False, "File too large"
        except OSError as e:
            return False, str(e)
        return True, (path, mime_for(name))

    # -- listing ------------------------------------------------------------------

    @staticmethod
    def _names(folder: str) -> List[str]:
        try:
            return sorted(os.listdir(folder), key=str.lower)
        except OSError:
            return []

    def _picture(self, root: str, parts: List[str]) -> Optional[int]:
        """The size of an listable picture, or None."""
        if not mime_for(parts[-1]):
            return None
        path = _inside(root, *parts)
        if not path or not os.path.isfile(path):
            return None
        try:
            size = os.path.getsize(path)
        except OSError:
            return None
        return size if size <= MAX_FILE_BYTES else None

    def list(self) -> Tuple[bool, Any]:
        folder, seq_folder = self.folder, self.seq_folder
        for f in (folder, seq_folder):
            try:
                os.makedirs(f, exist_ok=True)
            except OSError as e:
                return False, f"Cannot create {f}: {e}"
        if not os.access(folder, os.R_OK):
            return False, f"Cannot read {folder}"

        items: List[Dict[str, Any]] = []
        seen = set()
        for i, root in enumerate(self._image_roots()):
            sample = i > 0
            loose, groups = [], []
            for name in self._names(root):
                if not _plain(name):
                    continue
                sub = _inside(root, name)
                if sub and os.path.isdir(sub):
                    groups.append(name)
                    continue
                size = self._picture(root, [name])
                if size is not None:
                    loose.append({"name": name, "group": "", "bytes": size})
            for g in groups:
                for name in self._names(os.path.join(root, g)):
                    if not _plain(name):
                        continue
                    size = self._picture(root, [g, name])
                    if size is not None:
                        loose.append({"name": f"{g}/{name}", "group": g, "bytes": size})
            for it in loose:
                if it["name"] in seen or len(items) >= MAX_LISTED:
                    continue
                if sample:
                    it["sample"] = True
                seen.add(it["name"])
                items.append(it)

        folders: List[Dict[str, Any]] = []
        seen = set()
        for i, root in enumerate(self._seq_roots()):
            for name in self._names(root):
                if name in seen or not _plain(name) or len(folders) >= MAX_LISTED:
                    continue
                sub = _inside(root, name)
                if not sub or not os.path.isdir(sub):
                    continue
                frames = self._frame_names(sub)
                if not frames:
                    continue          # recorded-sequence folders (JSON only) land here
                seen.add(name)
                entry = {"name": name, "frames": len(frames), "first": frames[0], "last": frames[-1]}
                if i > 0:
                    entry["sample"] = True
                folders.append(entry)

        # Pictures in the folder first, then groups; samples after the user's own.
        items.sort(key=lambda it: (bool(it.get("sample")), it["group"] != "", it["group"].lower(), it["name"].lower()))
        return True, {"folder": folder, "seqFolder": seq_folder, "items": items, "folders": folders}

    def resolve(self, name: Any) -> Tuple[bool, Any]:
        """(True, (path, mime)) or (False, message)."""
        path = self.path_for(name)
        if not path:
            return False, "Invalid name"
        if not os.path.isfile(path):
            return False, "Not found"
        try:
            if os.path.getsize(path) > MAX_FILE_BYTES:
                return False, "File too large"
        except OSError as e:
            return False, str(e)
        return True, (path, mime_for(name.split("/")[-1]))


store = BackgroundStore()
