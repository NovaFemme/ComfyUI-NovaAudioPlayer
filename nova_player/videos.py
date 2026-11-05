"""
Saved videos from the player's "Save as video".

The browser records the video (core/video-export.js). With "Save to: ComfyUI
output" it uploads the finished file here, and it is written to

    <ComfyUI>/output/nova_player/videos/<name>.mp4|.webm

next to everything else ComfyUI makes. NOVA_VIDEOS_DIR overrides the folder.

SAFETY

- The name is cleaned to a small safe character set, given one of two
  extensions (.mp4, .webm), and must resolve directly inside the folder.
- Nothing is ever overwritten: a name already taken becomes "name (2)".
- The body is streamed to a hidden temporary file in the same folder and
  renamed into place only when complete, so a cancelled upload leaves no
  half file under a real name. Uploads are capped at MAX_BYTES.
- This module only creates files in that folder; it never reads, lists or
  deletes anything.
"""

import logging
import os
import re
import uuid
from typing import Any, Optional, Tuple

logger = logging.getLogger("NovaAudioPlayer")

EXTS = (".mp4", ".webm")
MAX_BYTES = 8 * 1024 * 1024 * 1024        # 8 GB — a long 4K render, not a disk filler
_SAFE = re.compile(r"[^0-9A-Za-z _\-.()]")


def default_root() -> str:
    override = os.environ.get("NOVA_VIDEOS_DIR")
    if override:
        return override
    try:
        import folder_paths  # only inside ComfyUI (stubbed by the devserver)
        base = folder_paths.get_output_directory()
        if base:
            return os.path.join(base, "nova_player", "videos")
    except Exception:
        pass
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(os.path.dirname(here), "videos")


def clean_name(name: Any) -> Optional[str]:
    """A safe file name with an allowed extension, or None."""
    if not isinstance(name, str):
        return None
    name = os.path.basename(name.replace("\\", "/"))
    stem, ext = os.path.splitext(name)
    ext = ext.lower()
    if ext not in EXTS:
        return None
    stem = _SAFE.sub("", stem)
    stem = re.sub(r"\s+", " ", stem).strip().strip(".")[:120].strip()
    if not stem:
        return None
    return stem + ext


class VideoStore:
    def __init__(self, root: Optional[str] = None):
        self._root = root

    @property
    def folder(self) -> str:
        return self._root or default_root()

    def target(self, name: Any) -> Tuple[bool, Any]:
        """(True, (final_path, temp_path, final_name)) or (False, message)."""
        clean = clean_name(name)
        if not clean:
            return False, "Invalid name (must end in .mp4 or .webm)"
        folder = self.folder
        try:
            os.makedirs(folder, exist_ok=True)
        except OSError as e:
            return False, f"Cannot create {folder}: {e}"
        real = os.path.realpath(folder)
        stem, ext = os.path.splitext(clean)
        final = clean
        n = 2
        while os.path.exists(os.path.join(real, final)):
            final = f"{stem} ({n}){ext}"
            n += 1
            if n > 9999:
                return False, "Too many files with that name"
        path = os.path.realpath(os.path.join(real, final))
        if os.path.dirname(path) != real:
            return False, "Invalid name"
        temp = os.path.join(real, f".upload-{uuid.uuid4().hex}.part")
        return True, (path, temp, final)

    def finish(self, temp: str, path: str) -> Tuple[bool, str]:
        """Move a complete upload into place without overwriting."""
        try:
            if os.path.exists(path):
                return False, "Name was taken during the upload"
            os.replace(temp, path)
            return True, path
        except OSError as e:
            return False, str(e)

    @staticmethod
    def discard(temp: str) -> None:
        try:
            if temp and os.path.basename(temp).startswith(".upload-") and os.path.isfile(temp):
                os.remove(temp)
        except OSError:
            pass


store = VideoStore()
