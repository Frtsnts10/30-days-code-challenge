"""Text decoding, cleaning and chunking helpers."""
import re

SENTENCE_END = re.compile(r"(?<=[.!?。！？])\s+")


class TextError(ValueError):
    """Raised for unusable input; the message is safe to show to users."""


def decode_upload(raw: bytes) -> str:
    """Decode uploaded bytes, trying common encodings."""
    if b"\x00" in raw[:4096]:
        raise TextError("This looks like a binary file, not a plain-text (.txt) file.")
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            text = raw.decode(enc)
            if enc == "utf-16" and not raw.startswith((b"\xff\xfe", b"\xfe\xff")):
                continue
            return text
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1")


def clean(text: str) -> str:
    """Normalise newlines and whitespace; keep paragraph breaks."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_long(piece: str, limit: int) -> list[str]:
    """Split a sentence longer than limit on spaces (hard cut as a last resort)."""
    out, cur = [], ""
    for word in piece.split(" "):
        while len(word) > limit:
            if cur:
                out.append(cur)
                cur = ""
            out.append(word[:limit])
            word = word[limit:]
        if len(cur) + len(word) + 1 > limit and cur:
            out.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}".strip()
    if cur:
        out.append(cur)
    return out


def chunk_text(text: str, limit: int = 1500) -> list[str]:
    """Split text into chunks of at most `limit` chars on sentence boundaries."""
    chunks: list[str] = []
    cur = ""
    for para in text.split("\n"):
        para = para.strip()
        if not para:
            continue
        for sent in SENTENCE_END.split(para):
            parts = _split_long(sent, limit) if len(sent) > limit else [sent]
            for part in parts:
                if cur and len(cur) + len(part) + 1 > limit:
                    chunks.append(cur)
                    cur = part
                else:
                    cur = f"{cur} {part}".strip()
        # paragraph break -> small pause via a period-free newline join
    if cur:
        chunks.append(cur)
    return [c for c in chunks if re.search(r"\w", c)]
