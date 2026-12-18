"""File storage: name sanitising, safe listing, streamed saving."""
import os
import re
import time
import uuid

CHUNK = 1024 * 1024
_BAD = re.compile(r'[\x00-\x1f<>:"/\\|?*]')


class StorageError(Exception):
    """Error with a message that is safe to show to the user."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def sanitize(name):
    """Return a safe single path component for an untrusted file name."""
    name = name.replace("\\", "/").split("/")[-1]
    name = _BAD.sub("_", name).strip().strip(".")
    if not name:
        raise StorageError("Invalid file name.")
    if len(name.encode()) > 200:
        stem, ext = os.path.splitext(name)
        name = stem[:100] + ext[:20]
    return name


def human(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024


class Storage:
    def __init__(self, root, max_size):
        self.root = os.path.abspath(root)
        self.max_size = max_size
        os.makedirs(self.root, exist_ok=True)

    def _unique(self, name):
        stem, ext = os.path.splitext(name)
        candidate, i = name, 1
        while os.path.exists(os.path.join(self.root, candidate)):
            i += 1
            candidate = f"{stem} ({i}){ext}"
        return candidate

    def list(self):
        items = []
        for entry in os.scandir(self.root):
            if entry.is_file() and not entry.name.endswith(".part"):
                st = entry.stat()
                items.append({"name": entry.name, "size": st.st_size, "modified": st.st_mtime})
        return sorted(items, key=lambda i: i["modified"], reverse=True)

    def path(self, name):
        """Resolve an existing stored file; only exact names from list() are accepted."""
        try:
            valid = sanitize(name) == name and not name.endswith(".part")
        except StorageError:
            valid = False
        if not valid:
            raise StorageError("File not found.", 404)
        full = os.path.join(self.root, name)
        if not os.path.isfile(full):
            raise StorageError("File not found.", 404)
        return full

    def delete(self, name):
        try:
            os.remove(self.path(name))
        except OSError as exc:
            raise StorageError(f"Could not delete file: {exc.strerror}", 500)

    def save(self, name, stream, length):
        """Stream exactly `length` bytes from `stream` to disk; return the stored name."""
        if length < 0:
            raise StorageError("Missing Content-Length.", 411)
        if length > self.max_size:
            raise StorageError(f"File too large (limit {human(self.max_size)}).", 413)
        name = self._unique(sanitize(name))
        tmp = os.path.join(self.root, f".{uuid.uuid4().hex}.part")
        try:
            remaining = length
            with open(tmp, "wb") as fh:
                while remaining:
                    chunk = stream.read(min(CHUNK, remaining))
                    if not chunk:
                        raise StorageError("Upload interrupted.", 400)
                    fh.write(chunk)
                    remaining -= len(chunk)
            os.replace(tmp, os.path.join(self.root, name))
        except OSError as exc:
            raise StorageError(f"Could not write file: {exc.strerror}", 507)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        return name

    def cleanup(self, ttl_seconds):
        """Delete files older than ttl_seconds; returns number removed."""
        if not ttl_seconds:
            return 0
        removed, cutoff = 0, time.time() - ttl_seconds
        for item in self.list():
            if item["modified"] < cutoff:
                try:
                    os.remove(os.path.join(self.root, item["name"]))
                    removed += 1
                except OSError:
                    pass
        return removed
