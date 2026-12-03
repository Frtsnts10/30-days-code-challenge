"""Cryptographically secure password generation and strength estimation."""

from __future__ import annotations

import math
import secrets
import string

LOWER = string.ascii_lowercase
UPPER = string.ascii_uppercase
DIGITS = string.digits
SYMBOLS = "!@#$%^&*()-_=+[]{};:,.?/~"
AMBIGUOUS = set("Il1O0o|`'\"")

MIN_LENGTH = 4
MAX_LENGTH = 256


class GeneratorError(ValueError):
    """Raised for invalid generator options."""


def _pools(lower: bool, upper: bool, digits: bool, symbols: bool, avoid_ambiguous: bool):
    pools = []
    for enabled, chars in ((lower, LOWER), (upper, UPPER), (digits, DIGITS), (symbols, SYMBOLS)):
        if not enabled:
            continue
        if avoid_ambiguous:
            chars = "".join(c for c in chars if c not in AMBIGUOUS)
        if chars:
            pools.append(chars)
    return pools


def generate_password(
    length: int = 20,
    lower: bool = True,
    upper: bool = True,
    digits: bool = True,
    symbols: bool = True,
    avoid_ambiguous: bool = False,
) -> str:
    """Return a random password containing at least one char of each enabled class."""
    if not isinstance(length, int) or isinstance(length, bool):
        raise GeneratorError("Length must be a whole number.")
    if length < MIN_LENGTH or length > MAX_LENGTH:
        raise GeneratorError(f"Length must be between {MIN_LENGTH} and {MAX_LENGTH}.")
    pools = _pools(lower, upper, digits, symbols, avoid_ambiguous)
    if not pools:
        raise GeneratorError("Enable at least one character type.")
    if length < len(pools):
        raise GeneratorError(f"Length {length} is too short for {len(pools)} character types.")
    everything = "".join(pools)
    chars = [secrets.choice(p) for p in pools]
    chars += [secrets.choice(everything) for _ in range(length - len(chars))]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def generate_pin(length: int = 6) -> str:
    if length < 3 or length > 32:
        raise GeneratorError("PIN length must be between 3 and 32.")
    return "".join(secrets.choice(DIGITS) for _ in range(length))


def entropy_bits(password: str) -> float:
    """Estimate entropy from the character classes used (upper bound)."""
    if not password:
        return 0.0
    pool = 0
    if any(c in LOWER for c in password):
        pool += 26
    if any(c in UPPER for c in password):
        pool += 26
    if any(c in DIGITS for c in password):
        pool += 10
    if any(not c.isalnum() or c not in string.ascii_letters + DIGITS for c in password):
        pool += len(SYMBOLS)
    pool = max(pool, 2)
    bits = len(password) * math.log2(pool)
    # penalise heavy repetition (e.g. "aaaaaaaa")
    unique_ratio = len(set(password)) / len(password)
    if unique_ratio < 0.5:
        bits *= unique_ratio * 2
    return round(bits, 1)


def strength(password: str) -> tuple[str, float]:
    """Return (label, entropy_bits)."""
    bits = entropy_bits(password)
    if bits < 28:
        label = "Very weak"
    elif bits < 40:
        label = "Weak"
    elif bits < 60:
        label = "Fair"
    elif bits < 80:
        label = "Strong"
    else:
        label = "Very strong"
    return label, bits
