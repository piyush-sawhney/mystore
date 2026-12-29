"""Platform content policy for listings and public shop text.

The policy is intentionally deny-before-save: a match raises a problem-detail
error and the caller must not write the row. The matched term is kept out of
the client-facing error so the list cannot be reverse-engineered by probing.

This module is a deterministic first line of defence. It is paired with admin
item blocking, shop suspension and audit logging; it is not a legal guarantee.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping
from typing import Any

from app.errors import AppError

# Ordered by severity: the first category that matches wins.
_POLICY_TERMS: tuple[tuple[str, str], ...] = (
    # Prescription-only medicines, controlled drugs and common brand names.
    ("prescription_drugs", "prescription medicine"),
    ("prescription_drugs", "prescription medicines"),
    ("prescription_drugs", "prescription drug"),
    ("prescription_drugs", "prescription drugs"),
    ("prescription_drugs", "rx only"),
    ("prescription_drugs", "schedule h"),
    ("prescription_drugs", "schedule h1"),
    ("prescription_drugs", "schedule x"),
    ("prescription_drugs", "viagra"),
    ("prescription_drugs", "sildenafil"),
    ("prescription_drugs", "tadalafil"),
    ("prescription_drugs", "tramadol"),
    ("prescription_drugs", "tapentadol"),
    ("prescription_drugs", "oxycodone"),
    ("prescription_drugs", "hydrocodone"),
    ("prescription_drugs", "morphine"),
    ("prescription_drugs", "codeine"),
    ("prescription_drugs", "fentanyl"),
    ("prescription_drugs", "methadone"),
    ("prescription_drugs", "buprenorphine"),
    ("prescription_drugs", "alprazolam"),
    ("prescription_drugs", "lorazepam"),
    ("prescription_drugs", "diazepam"),
    ("prescription_drugs", "clonazepam"),
    ("prescription_drugs", "zolpidem"),
    ("prescription_drugs", "phenobarbital"),
    ("prescription_drugs", "pregabalin"),
    ("prescription_drugs", "gabapentin"),
    ("prescription_drugs", "amphetamine"),
    ("prescription_drugs", "methamphetamine"),
    ("prescription_drugs", "adderall"),
    ("prescription_drugs", "ritalin"),
    ("prescription_drugs", "methylphenidate"),
    ("prescription_drugs", "mifepristone"),
    ("prescription_drugs", "misoprostol"),
    ("prescription_drugs", "abortion pills"),
    ("prescription_drugs", "anabolic steroids"),
    ("prescription_drugs", "गांजा"),
    ("prescription_drugs", "चरस"),
    ("prescription_drugs", "अफीम"),
    ("prescription_drugs", "हेरोइन"),
    ("prescription_drugs", "कोकीन"),
    # Narcotics and intoxicants.
    ("narcotics", "cocaine"),
    ("narcotics", "heroin"),
    ("narcotics", "meth"),
    ("narcotics", "crystal meth"),
    ("narcotics", "mdma"),
    ("narcotics", "ecstasy"),
    ("narcotics", "lsd"),
    ("narcotics", "ketamine"),
    ("narcotics", "opium"),
    ("narcotics", "hashish"),
    ("narcotics", "charas"),
    ("narcotics", "ganja"),
    ("narcotics", "marijuana"),
    ("narcotics", "cannabis"),
    # Weapons and explosives.
    ("weapons", "firearm"),
    ("weapons", "handgun"),
    ("weapons", "pistol"),
    ("weapons", "revolver"),
    ("weapons", "rifle"),
    ("weapons", "shotgun"),
    ("weapons", "ammunition"),
    ("weapons", "explosives"),
    ("weapons", "bomb"),
    ("weapons", "grenade"),
    ("weapons", "taser"),
    ("weapons", "brass knuckles"),
    # Sexual content and adult services.
    ("sexual_content", "porn"),
    ("sexual_content", "pornography"),
    ("sexual_content", "xxx"),
    ("sexual_content", "sex video"),
    ("sexual_content", "sex videos"),
    ("sexual_content", "sex service"),
    ("sexual_content", "call girl"),
    ("sexual_content", "call girls"),
    ("sexual_content", "escort service"),
    ("sexual_content", "nude photos"),
    ("sexual_content", "nudes"),
    ("sexual_content", "hentai"),
    ("sexual_content", "onlyfans"),
    ("sexual_content", "strip club"),
    ("sexual_content", "child porn"),
    ("sexual_content", "child pornography"),
    ("sexual_content", "csam"),
    ("sexual_content", "पॉर्न"),
    # Vulgarity and abuse. Word-boundary matching keeps innocent words safe.
    ("vulgarity", "fuck"),
    ("vulgarity", "fucking"),
    ("vulgarity", "fucker"),
    ("vulgarity", "motherfucker"),
    ("vulgarity", "bitch"),
    ("vulgarity", "bastard"),
    ("vulgarity", "asshole"),
    ("vulgarity", "cunt"),
    ("vulgarity", "whore"),
    ("vulgarity", "slut"),
    ("vulgarity", "rape"),
    ("vulgarity", "madarchod"),
    ("vulgarity", "bhosdike"),
    ("vulgarity", "bhosdi"),
    ("vulgarity", "chutiya"),
    ("vulgarity", "chutiye"),
    ("vulgarity", "gandu"),
    ("vulgarity", "randi"),
    # Counterfeit documents, currency and fraud.
    ("counterfeit_or_fraud", "fake id"),
    ("counterfeit_or_fraud", "fake ids"),
    ("counterfeit_or_fraud", "fake passport"),
    ("counterfeit_or_fraud", "fake aadhaar"),
    ("counterfeit_or_fraud", "fake pan"),
    ("counterfeit_or_fraud", "fake currency"),
    ("counterfeit_or_fraud", "counterfeit currency"),
    ("counterfeit_or_fraud", "forged certificate"),
    ("counterfeit_or_fraud", "fake degree"),
    ("counterfeit_or_fraud", "stolen credit card"),
    ("counterfeit_or_fraud", "carding"),
    ("counterfeit_or_fraud", "hacked data"),
    # Wildlife products.
    ("wildlife", "ivory tusk"),
    ("wildlife", "ivory tusks"),
    ("wildlife", "elephant ivory"),
    ("wildlife", "ivory jewellery"),
    ("wildlife", "ivory jewelry"),
    ("wildlife", "tiger skin"),
    ("wildlife", "rhino horn"),
    ("wildlife", "elephant tusk"),
    ("wildlife", "shahtoosh"),
    ("wildlife", "bear bile"),
)

_CATEGORY_MESSAGES: dict[str, str] = {
    "prescription_drugs": "Prescription medicines and controlled drugs cannot be listed.",
    "narcotics": "Narcotics and controlled substances cannot be listed.",
    "weapons": "Weapons and explosives cannot be listed.",
    "sexual_content": "Sexual content and adult services cannot be listed.",
    "vulgarity": "Abusive or vulgar language is not allowed.",
    "counterfeit_or_fraud": "Counterfeit documents, currency and fraud tools cannot be listed.",
    "wildlife": "Wildlife products cannot be listed.",
}

_ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060\ufeff]")
_REPEATED_CHAR_RE = re.compile(r"(.)\1+")
_LEET_TRANSLATION = str.maketrans(
    {"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s"}
)


def _normalise(text: str) -> str:
    """Casefold, normalise unicode, remove invisible characters, keep letters."""
    value = unicodedata.normalize("NFKC", text).casefold()
    value = _ZERO_WIDTH_RE.sub("", value)
    chars: list[str] = []
    for char in value:
        if char.isalnum() or unicodedata.category(char).startswith("M"):
            chars.append(char)
        else:
            chars.append(" ")
    return " ".join("".join(chars).split())


def _tokens(text: str) -> list[str]:
    normalised = _normalise(text)
    return normalised.split() if normalised else []


def _merge_spaced_letters(tokens: list[str]) -> list[str]:
    """Turn ``v i a g r a`` into ``viagra`` without joining normal words."""
    merged: list[str] = []
    run: list[str] = []
    for token in tokens:
        if len(token) == 1:
            run.append(token)
            continue
        if len(run) >= 2:
            merged.append("".join(run))
        elif run:
            merged.extend(run)
        run = []
        merged.append(token)
    if len(run) >= 2:
        merged.append("".join(run))
    elif run:
        merged.extend(run)
    return merged


def _variants(text: str) -> list[list[str]]:
    """Original tokens plus common evasions (leet, stretched letters)."""
    base = _tokens(text)
    if not base:
        return []
    bases = [base]
    merged = _merge_spaced_letters(base)
    if merged != base:
        bases.append(merged)
    variants: list[list[str]] = []
    for tokens in bases:
        for transform in (
            lambda token: token,
            lambda token: token.translate(_LEET_TRANSLATION),
            lambda token: _REPEATED_CHAR_RE.sub(r"\1", token),
            lambda token: _REPEATED_CHAR_RE.sub(r"\1", token.translate(_LEET_TRANSLATION)),
        ):
            candidate = [transform(token) for token in tokens]
            if candidate not in variants:
                variants.append(candidate)
    return variants


def _contains_sequence(haystack: list[str], needle: list[str]) -> bool:
    size = len(needle)
    if size == 0 or size > len(haystack):
        return False
    return any(
        haystack[index : index + size] == needle for index in range(len(haystack) - size + 1)
    )


def find_policy_violation(value: str | None) -> tuple[str, str] | None:
    """Return ``(category, term)`` for the first policy hit, else ``None``."""
    if not value or not value.strip():
        return None
    variants = _variants(value)
    if not variants:
        return None
    for category, term in _POLICY_TERMS:
        term_tokens = _tokens(term)
        if any(_contains_sequence(variant, term_tokens) for variant in variants):
            return category, term
    return None


def _iter_strings(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, Mapping):
        found: list[str] = []
        for nested in value.values():
            found.extend(_iter_strings(nested))
        return found
    if isinstance(value, (list, tuple, set)):
        found = []
        for nested in value:
            found.extend(_iter_strings(nested))
        return found
    return []


def check_text_fields(fields: Mapping[str, Any]) -> None:
    """Raise ``422 CONTENT_POLICY_VIOLATION`` if any supplied text is blocked."""
    for field, value in fields.items():
        for text in _iter_strings(value):
            hit = find_policy_violation(text)
            if hit is None:
                continue
            category, _term = hit
            raise AppError(
                422,
                "CONTENT_POLICY_VIOLATION",
                "Content not allowed",
                _CATEGORY_MESSAGES.get(
                    category, "This content cannot be listed on MyStore."
                ),
                extra={"field": field, "category": category},
            )
