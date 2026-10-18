"""
Background images for decorative renderers.

Decorative views (Halo first) can show a picture behind themselves, with
effects that react to the music. The user drops image files into one folder
and picks one from a dropdown in the settings drawer. See web/core/backdrop.js.

WHERE THE FILES LIVE

    <ComfyUI>/user/nova_player/backgrounds/<file>

ComfyUI's `user` folder, for the same reason as recorded sequences: a reinstall
replaces the package directory, and `user` is what people already back up.
Falls back to `output`, then the package. NOVA_BACKGROUNDS_DIR overrides.
One folder shared by every renderer: a picture is not tied to a view.

This module only lists and serves files. It never writes, renames or deletes
anything in the folder. The listing creates the folder if it is missing, so the
path the drawer shows always exists for the user to open.

SAFETY

A requested name must be a plain file name (no separators, not hidden), carry
an allowed image extension, and resolve inside the folder. Anything else is
refused before the filesystem is touched.
"""

import logging
import os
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


def mime_for(name: str) -> Optional[str]:
    return MIME.get(os.path.splitext(name)[1].lower())


class BackgroundStore:
    def __init__(self, root: Optional[str] = None):
        self._root = root

    @property
    def folder(self) -> str:
        return self._root or default_root()

    def path_for(self, name: Any) -> Optional[str]:
        """The file for a name, or None if the name is unusable or escapes."""
        if not isinstance(name, str) or not name or len(name) > 255:
            return None
        if name != os.path.basename(name) or "/" in name or "\\" in name:
            return None
        if name.startswith(".") or "\x00" in name:
            return None
        if not mime_for(name):
            return None
        folder = os.path.realpath(self.folder)
        path = os.path.realpath(os.path.join(folder, name))
        if os.path.dirname(path) != folder:
            return None
        return path

    def list(self) -> Tuple[bool, Any]:
        folder = self.folder
        try:
            os.makedirs(folder, exist_ok=True)
        except OSError as e:
            return False, f"Cannot create {folder}: {e}"
        items: List[Dict[str, Any]] = []
        try:
            names = sorted(os.listdir(folder), key=str.lower)
        except OSError as e:
            return False, f"Cannot read {folder}: {e}"
        for name in names:
            path = self.path_for(name)
            if not path or not os.path.isfile(path):
                continue
            try:
                size = os.path.getsize(path)
            except OSError:
                continue
            if size > MAX_FILE_BYTES:
                continue
            items.append({"name": name, "bytes": size})
            if len(items) >= MAX_LISTED:
                break
        return True, {"folder": folder, "items": items}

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
        return True, (path, mime_for(name))


store = BackgroundStore()
