"""
OCR expiry-date verification — Django port of Node ``ocr.service.ts``.

Pure functions (``extract_date_from_text``, ``normalize_typed_date``,
``evaluate_expiry_date``) reproduce the Node logic exactly, including the
BB/BBF priority over production stamps ("P:05/06/25 BB:04/09/26" ->
2026-09-04). Image recognition uses pytesseract (Tesseract binary) with the
same bounded variant pipeline as Node/sharp: raw attempt, then grayscale +
contrast + upscaling, threshold variants (160 light packaging / 100 dark
surfaces), rotations for tilted stamps, PSM 11 (sparse text) / 6 (block),
and a separate Arabic (ara+eng) fallback worker. If Tesseract is unavailable
the caller falls back to MANUAL_REVIEW, exactly like Node.
"""

from __future__ import annotations

import calendar
import io
import logging
import os
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from django.conf import settings

logger = logging.getLogger(__name__)

ALGIERS = ZoneInfo("Africa/Algiers")

MONTH_MAP = {
    "jan": 1, "janvier": 1, "january": 1,
    "feb": 2, "fev": 2, "fevr": 2, "fevrier": 2, "février": 2, "february": 2,
    "mar": 3, "mars": 3, "march": 3,
    "apr": 4, "avr": 4, "avril": 4, "april": 4,
    "may": 5, "mai": 5,
    "jun": 6, "juin": 6, "june": 6,
    "jul": 7, "juil": 7, "juillet": 7, "july": 7,
    "aug": 8, "aout": 8, "août": 8, "august": 8,
    "sep": 9, "sept": 9, "septembre": 9, "september": 9,
    "oct": 10, "octobre": 10, "october": 10,
    "nov": 11, "novembre": 11, "november": 11,
    "dec": 12, "decembre": 12, "décembre": 12, "december": 12,
    # Arabic month names, including Algerian dialect forms (جانفي، فيفري، جوان، جويلية، أوت...).
    "جانفي": 1, "يناير": 1,
    "فيفري": 2, "فبراير": 2,
    "مارس": 3,
    "أفريل": 4, "أبريل": 4,
    "ماي": 5, "مايو": 5,
    "جوان": 6, "يونيو": 6,
    "جويلية": 7, "يوليو": 7,
    "أوت": 8, "أغسطس": 8,
    "سبتمبر": 9,
    "أكتوبر": 10,
    "نوفمبر": 11,
    "ديسمبر": 12,
}

EXPIRY_LABEL_REGEX = re.compile(
    r"(?:^|[^a-z])(bbf|bbe|bb|exp|dlc|dluo)(?:[^a-z]|$)"
    r"|\b(best\s*before|use\s*by|consomm\w*|avant|valable|p[ée]rem\w*|perim\w*|date\s+limite|expiry|expir\w*)"
    r"|(انتهاء الصلاحية|انتهاء|الصلاحية|صلاحية|ينتهي|يصلح حتى|صالح حتى)",
    re.IGNORECASE,
)

PRODUCTION_LABEL_REGEX = re.compile(
    r"(?:^|[^a-z])(p|prod|mfg|fab)(?:\s*[:.\-]|\s+)"
    r"|\b(production|fabrication|manufactur\w*)\b"
    r"|(تاريخ الإنتاج|الإنتاج|انتاج|تعبئة)",
    re.IGNORECASE,
)

DIGITS = "[0-9OoIl|]"


def is_valid_calendar_date(year: int, month: int, day: int) -> bool:
    if month < 1 or month > 12 or day < 1 or day > 31 or year < 2000 or year > 2100:
        return False
    try:
        parsed = date(year, month, day)
    except ValueError:
        return False
    return (parsed.year, parsed.month, parsed.day) == (year, month, day)


def format_iso_date(year: int, month: int, day: int) -> str:
    return f"{year}-{month:02d}-{day:02d}"


def to_algiers_date_string(value: datetime | None = None) -> str:
    """Format a datetime as YYYY-MM-DD in Africa/Algiers (UTC+1)."""
    moment = value or datetime.now(timezone.utc)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(ALGIERS).strftime("%Y-%m-%d")


def ocr_digits_to_number(token: str) -> int:
    normalized = token.replace("O", "0").replace("o", "0")
    normalized = normalized.replace("I", "1").replace("l", "1").replace("|", "1")
    chars = []
    for ch in normalized:
        code = ord(ch)
        if 0x0660 <= code <= 0x0669:  # Arabic-Indic digits
            chars.append(str(code - 0x0660))
        elif 0x06F0 <= code <= 0x06F9:  # Extended Arabic-Indic digits
            chars.append(str(code - 0x06F0))
        else:
            chars.append(ch)
    return int("".join(chars))


def normalize_arabic_indic_digits(text: str) -> str:
    chars = []
    for ch in text:
        code = ord(ch)
        if 0x0660 <= code <= 0x0669:
            chars.append(str(code - 0x0660))
        elif 0x06F0 <= code <= 0x06F9:
            chars.append(str(code - 0x06F0))
        else:
            chars.append(ch)
    return "".join(chars)


def _pattern_ymd(m) -> str | None:
    y = int(m.group(1))
    mo = ocr_digits_to_number(m.group(2))
    d = ocr_digits_to_number(m.group(3))
    return format_iso_date(y, mo, d) if is_valid_calendar_date(y, mo, d) else None


def _pattern_dmy(m) -> str | None:
    d = ocr_digits_to_number(m.group(1))
    mo = ocr_digits_to_number(m.group(2))
    raw_y = ocr_digits_to_number(m.group(3))
    y = 2000 + raw_y if raw_y < 100 else raw_y
    return format_iso_date(y, mo, d) if is_valid_calendar_date(y, mo, d) else None


def _pattern_month_name(m) -> str | None:
    d = int(m.group(1))
    mo = MONTH_MAP.get(m.group(2).lower())
    raw_y = int(m.group(3))
    y = 2000 + raw_y if raw_y < 100 else raw_y
    return format_iso_date(y, mo, d) if mo and is_valid_calendar_date(y, mo, d) else None


def _pattern_my(m) -> str | None:
    mo = ocr_digits_to_number(m.group(1))
    y = int(m.group(2))
    if mo < 1 or mo > 12:
        return None
    return format_iso_date(y, mo, calendar.monthrange(y, mo)[1])


def _pattern_myy(m) -> str | None:
    mo = ocr_digits_to_number(m.group(1))
    y = 2000 + ocr_digits_to_number(m.group(2))
    if mo < 1 or mo > 12:
        return None
    return format_iso_date(y, mo, calendar.monthrange(y, mo)[1])


def _pattern_compact_dmy(m) -> str | None:
    # Stamp read with the first separator lost by OCR: "1703/2026" = JJMM/AAAA.
    d = ocr_digits_to_number(m.group(1))
    mo = ocr_digits_to_number(m.group(2))
    y = int(m.group(3))
    return format_iso_date(y, mo, d) if is_valid_calendar_date(y, mo, d) else None


# Separators tolerate stray spaces ("04/09- 26"): dot-matrix stamps often
# break the date token apart, and the full DMY match must win over the
# partial MM/AA match ("04/09" alone would wrongly yield 2009-04-30). The
# degree sign is accepted as a separator: OCR frequently reads a broken
# slash/dot-matrix separator as "°" (e.g. "09°26").
SEP = r"[/.\-°]"
_DATE_PATTERNS = [
    (re.compile(rf"\b(20\d{{2}})\s*{SEP}\s*({DIGITS}{{1,2}})\s*{SEP}\s*({DIGITS}{{1,2}})\b"), _pattern_ymd),
    (re.compile(rf"\b({DIGITS}{{1,2}})\s*{SEP}\s*({DIGITS}{{1,2}})\s*{SEP}\s*({DIGITS}{{2,4}})\b"), _pattern_dmy),
    (re.compile(rf"\b({DIGITS}{{2}})({DIGITS}{{2}}){SEP}(20\d{{2}})\b"), _pattern_compact_dmy),
    (
        re.compile(r"\b(\d{1,2})\s+([a-zàâäéèêëïîôöùûüç\u0600-\u06FF]+)\s+(20\d{2}|\d{2})\b", re.IGNORECASE),
        _pattern_month_name,
    ),
    (re.compile(rf"\b({DIGITS}{{1,2}}){SEP}(20\d{{2}})\b"), _pattern_my),
    (re.compile(rf"\b({DIGITS}{{1,2}}){SEP}({DIGITS}{{2}})\b"), _pattern_myy),
]


def extract_date_from_text(raw_text: str) -> str | None:
    """Extract an expiry date (YYYY-MM-DD) from raw OCR text.

    Every date in the text is collected as a candidate and scored from the
    label immediately preceding it (since the previous date on the same line):
    expiry labels (EXP, DLC, DLUO, BB, BBF, BBE, best before...) score high,
    production labels (P:, PROD, MFG...) are discarded when another candidate
    exists, and unlabeled dates are kept as a fallback. A lone production
    date yields None instead of a misleading expiry date.
    """
    if not raw_text:
        return None

    lines = [
        line.strip()
        for line in normalize_arabic_indic_digits(raw_text).splitlines()
        if line.strip()
    ]

    candidates: list[dict[str, Any]] = []

    for line_index, line in enumerate(lines):
        matches: list[dict[str, Any]] = []
        for regex, parse in _DATE_PATTERNS:
            for m in regex.finditer(line):
                iso_date = parse(m)
                if not iso_date:
                    continue
                matches.append({"start": m.start(), "end": m.end(), "isoDate": iso_date})

        # Keep non-overlapping matches, earliest (then longest) first.
        matches.sort(key=lambda item: (item["start"], -item["end"]))
        kept: list[dict[str, Any]] = []
        last_end = -1
        for match in matches:
            if match["start"] < last_end:
                continue
            kept.append(match)
            last_end = match["end"]

        for kept_index, match in enumerate(kept):
            context_start = kept[kept_index - 1]["end"] if kept_index > 0 else 0
            context_tail = line[context_start:match["start"]][-30:]
            expiry = bool(EXPIRY_LABEL_REGEX.search(context_tail))
            production = (not expiry) and bool(PRODUCTION_LABEL_REGEX.search(context_tail))
            line_has_expiry_before = bool(EXPIRY_LABEL_REGEX.search(line[:match["start"]]))
            candidates.append(
                {
                    "isoDate": match["isoDate"],
                    "order": line_index * 1000 + match["start"],
                    "score": 100 if expiry else 40 if line_has_expiry_before else -100 if production else 0,
                    "production": production,
                }
            )

    if not candidates:
        return None

    usable = [c for c in candidates if not c["production"]]
    if not usable:
        return None

    usable.sort(key=lambda c: (-c["score"], c["order"]))
    return usable[0]["isoDate"]


def normalize_typed_date(raw: str) -> str:
    trimmed = (raw or "").strip()
    if not trimmed:
        return ""

    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", trimmed):
        return trimmed

    if re.match(r"\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}", trimmed):
        normalized = trimmed.replace(" ", "T", 1)
        try:
            parsed = datetime.fromisoformat(normalized.replace("Z", "+00:00"))
            return to_algiers_date_string(parsed)
        except ValueError:
            pass

    extracted = extract_date_from_text(trimmed)
    return extracted or trimmed


def date_word_confidence(words: list[dict[str, Any]] | None, extracted_date: str | None) -> float | None:
    """Confidence of the word(s) forming ``extractedDate`` (0..1), or None."""
    if not words or not extracted_date:
        return None

    confidences: list[float] = []
    for i, word in enumerate(words):
        if extract_date_from_text(word["text"]) == extracted_date:
            confidences.append(word["confidence"])
            continue
        for size in (2, 3):
            if i + size > len(words):
                continue
            window = words[i:i + size]
            texts = [w["text"].strip() for w in window]
            # Fragments may themselves carry separators ("04/09-" + "26"):
            # try both plain concatenation and hyphen-joining, and only keep
            # windows made solely of date characters.
            for joined in {"".join(texts), "-".join(texts)}:
                if not re.fullmatch(r"[0-9OoIl|/\-.°]+", joined):
                    continue
                if extract_date_from_text(joined) == extracted_date:
                    confidences.append(sum(w["confidence"] for w in window) / len(window))

    if not confidences:
        return None
    return max(0.0, min(1.0, max(confidences)))


def attempt_date_confidence(attempt: dict[str, Any]) -> dict[str, Any]:
    extracted_date = extract_date_from_text(attempt["text"])
    word_confidence = date_word_confidence(attempt.get("words"), extracted_date)
    return {
        "extractedDate": extracted_date,
        "confidence": word_confidence if word_confidence is not None else attempt["confidence"],
    }


def select_best_ocr_attempt(attempts: list[dict[str, Any]]) -> dict[str, Any] | None:
    best: dict[str, Any] | None = None
    best_has_date = False

    for attempt in attempts:
        evaluated = attempt_date_confidence(attempt)
        has_date = evaluated["extractedDate"] is not None
        if (
            best is None
            or (has_date and not best_has_date)
            or (has_date == best_has_date and evaluated["confidence"] > best["confidence"])
        ):
            best = {
                "label": attempt["label"],
                "text": attempt["text"],
                "confidence": evaluated["confidence"],
                "extractedDate": evaluated["extractedDate"],
            }
            best_has_date = has_date

    return best


def evaluate_expiry_date(
    *,
    typed_date: str,
    extracted_date: str | None,
    confidence: float,
    threshold: float | None = None,
    today: datetime | None = None,
) -> dict[str, Any]:
    """Compare the OCR result and confidence against the typed expiry date."""
    limit = threshold if threshold is not None else float(getattr(settings, "OCR_CONFIDENCE_THRESHOLD", 0.7))
    normalized_typed = normalize_typed_date(typed_date)
    today_str = to_algiers_date_string(today)
    rounded = round(float(confidence), 2)

    if not extracted_date or confidence < limit:
        return {
            "result": "UNCERTAIN",
            "status": "MANUAL_REVIEW",
            "extractedDate": extracted_date,
            "typedDate": normalized_typed,
            "confidence": rounded,
        }

    if extracted_date < today_str:
        return {
            "result": "EXPIRED_DATE",
            "status": "AUTO_DECIDED",
            "extractedDate": extracted_date,
            "typedDate": normalized_typed,
            "confidence": rounded,
            "rejectionReason": f"Date de péremption dépassée détectée sur l'emballage ({extracted_date}).",
        }

    if extracted_date == normalized_typed:
        return {
            "result": "MATCH",
            "status": "AUTO_DECIDED",
            "extractedDate": extracted_date,
            "typedDate": normalized_typed,
            "confidence": rounded,
        }

    return {
        "result": "MISMATCH",
        "status": "AUTO_DECIDED",
        "extractedDate": extracted_date,
        "typedDate": normalized_typed,
        "confidence": rounded,
        "rejectionReason": (
            f"Date détectée ({extracted_date}) différente de la date saisie ({normalized_typed})."
        ),
    }


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102
        return None


def fetch_image_buffer(photo_url: str) -> bytes:
    """Fetch an offer date image safely (SSRF + path traversal guards).

    External URLs are restricted strictly to the MS2_BASE_URL origin (no
    redirects); ``/media/...`` paths resolve against MS2_BASE_URL; relative
    local filenames are restricted strictly inside UPLOAD_DIR.
    """
    trimmed = (photo_url or "").strip()
    if not trimmed:
        raise ValueError("URL de photo vide.")

    allowed_bases = []
    for raw_base in (
        getattr(settings, "MS2_BASE_URL", "http://localhost:3002"),
        os.environ.get("MS2_URL", ""),
        os.environ.get("MEDIA_BASE_URL", ""),
    ):
        raw_str = str(raw_base or "").strip()
        if raw_str and "://" in raw_str:
            allowed_bases.append(urlparse(raw_str))
    if not allowed_bases:
        allowed_bases = [urlparse("http://localhost:3002")]
    allowed_base = allowed_bases[0]
    timeout = float(getattr(settings, "MS2_TIMEOUT_SECONDS", 8))
    opener = urllib.request.build_opener(_NoRedirectHandler)

    def fetch(url: str) -> bytes:
        request = urllib.request.Request(url, headers={"Accept": "image/*"})
        with opener.open(request, timeout=timeout) as response:
            return response.read()

    if re.match(r"^https?://", trimmed, re.IGNORECASE):
        parsed = urlparse(trimmed)
        if not any(
            parsed.scheme == base.scheme and parsed.netloc == base.netloc
            for base in allowed_bases
        ):
            raise ValueError(f"Origine photo non autorisée (SSRF bloquée) : {parsed.scheme}://{parsed.netloc}")
        return fetch(parsed.geturl())

    if ".." in trimmed or "\\" in trimmed:
        raise ValueError("Chemin de fichier non autorisé.")

    if trimmed.startswith("/media/"):
        target = urlparse(trimmed)
        if target.netloc and target.netloc != allowed_base.netloc:
            raise ValueError(f"Origine photo non autorisée : {target.scheme}://{target.netloc}")
        url = f"{allowed_base.scheme}://{allowed_base.netloc}{target.path}"
        if target.query:
            url += f"?{target.query}"
        return fetch(url)

    if Path(trimmed).is_absolute() or trimmed.startswith("/"):
        raise ValueError("Chemin absolu refusé pour la lecture locale.")

    base_dir = Path(getattr(settings, "UPLOAD_DIR", Path("uploads") / "reports")).resolve()
    resolved = (base_dir / trimmed).resolve()
    if base_dir not in resolved.parents and resolved != base_dir:
        raise ValueError("Chemin hors du répertoire uploads autorisé.")
    return resolved.read_bytes()


_ocr_lock = threading.Lock()


def _run_tesseract(image, *, lang: str, psm: str, timeout: float | None = None) -> dict[str, Any]:
    """Run Tesseract once per attempt.

    ``image_to_data`` alone carries words, confidences and line structure, so
    the text is rebuilt from it (one line per block/paragraph/line group)
    instead of paying for a second ``image_to_string`` Tesseract process.
    """
    import pytesseract

    config = f"--psm {psm}"
    kwargs: dict[str, Any] = {"lang": lang, "config": config, "output_type": pytesseract.Output.DICT}
    if timeout is not None:
        kwargs["timeout"] = max(0.5, float(timeout))
    data = pytesseract.image_to_data(image, **kwargs)
    texts = data.get("text", [])
    confs = data.get("conf", [])
    blocks = data.get("block_num", [])
    pars = data.get("par_num", [])
    lines = data.get("line_num", [])

    words = []
    confidences = []
    text_lines: dict[tuple[Any, Any, Any], list[str]] = {}
    for idx, word_text in enumerate(texts):
        if not str(word_text).strip():
            continue
        try:
            value = float(confs[idx]) if idx < len(confs) else -1.0
        except (TypeError, ValueError):
            continue
        if value < 0:
            continue
        words.append({"text": str(word_text), "confidence": max(0.0, min(1.0, value / 100.0))})
        confidences.append(value / 100.0)
        key = (
            blocks[idx] if idx < len(blocks) else 0,
            pars[idx] if idx < len(pars) else 0,
            lines[idx] if idx < len(lines) else 0,
        )
        text_lines.setdefault(key, []).append(str(word_text))
    text = "\n".join(" ".join(parts) for parts in text_lines.values())
    global_confidence = sum(confidences) / len(confidences) if confidences else 0.0
    return {"text": text, "confidence": max(0.0, min(1.0, global_confidence)), "words": words}


def _preprocess_variants(image_buffer: bytes):
    """Yield (label, PIL image, psm) variants like the Node sharp pipeline.

    Two porting traps measured on real packaging photos (can + bottle):
    PIL ``rotate()`` turns counter-clockwise while sharp/libvips rotates
    clockwise, so the angle must be negated to reproduce the Node attempts
    (the bottle stamp needs sharp +20 degrees, read at 89% by Node and
    never by the un-negated PIL version); and PIL's default NEAREST resize
    destroys dot-matrix text — rotated variants use BICUBIC, straight ones
    LANCZOS (sharp's default kernel). A stronger blur (3.0) variant is
    measured on the bottle: it reconnects the stamp dots into "1703/2026".
    """
    from PIL import Image, ImageFilter, ImageOps

    opened = Image.open(io.BytesIO(image_buffer))
    opened.load()
    # Phone photos often arrive EXIF-rotated; sharp's rotate() auto-applies
    # EXIF orientation, PIL does not — transpose once, up front.
    base_image = ImageOps.exif_transpose(opened)
    yield ("original", base_image.copy(), "6")

    def on_white(img):
        if img.mode == "RGB":
            return img.copy()
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            rgba = img.convert("RGBA")
            background = Image.new("RGB", rgba.size, "white")
            background.paste(rgba, mask=rgba.split()[3])
            return background
        return img.convert("RGB")

    def prepared(img, resample):
        img = ImageOps.grayscale(img)
        img = ImageOps.autocontrast(img)
        if img.width != 1600:
            height = max(1, round(img.height * 1600 / img.width)) if img.width else img.height
            img = img.resize((1600, height), resample=resample)
        return img

    def threshold(img, value: int):
        return img.point(lambda p: 255 if p > value else 0)

    try:
        rgb = on_white(base_image)
        gray = prepared(rgb.copy(), Image.LANCZOS)
        yield ("gray-upscale-psm11", gray.filter(ImageFilter.SHARPEN), "11")

        def rotated_variant(angle: int, blur: float, label: str):
            # PIL angle is counter-clockwise; negate for sharp equivalence.
            rotated = prepared(
                rgb.copy().rotate(-angle, expand=False, fillcolor="white"), Image.BICUBIC
            )
            return (label, threshold(rotated.filter(ImageFilter.GaussianBlur(blur)), 160), "11")

        yield rotated_variant(20, 1.2, "th160-rot20-psm11")
        yield rotated_variant(20, 3.0, "th160-rot20-blur3-psm11")
        yield rotated_variant(10, 1.2, "th160-rot10-psm11")
        yield rotated_variant(-10, 1.2, "th160-rot-10-psm11")
        yield ("th160-rot0-psm11", threshold(gray.filter(ImageFilter.GaussianBlur(1.2)), 160), "11")
        yield ("th100-psm11", threshold(gray.filter(ImageFilter.GaussianBlur(1.2)), 100), "11")
        yield ("th100-psm6", threshold(gray.filter(ImageFilter.GaussianBlur(1.2)), 100), "6")
        # Dark-surface variants measured on the metal can lid: BICUBIC with a
        # light blur reads the clean "BB:04/09/26" line, and a white padding
        # border lifts Tesseract's word confidence for the same stamp.
        gray_bicubic = prepared(rgb.copy(), Image.BICUBIC)
        yield (
            "th100-bicubic-blur08-psm6",
            threshold(gray_bicubic.filter(ImageFilter.GaussianBlur(0.8)), 100),
            "6",
        )
        padded = ImageOps.expand(
            threshold(gray.filter(ImageFilter.GaussianBlur(1.2)), 100), border=60, fill=255
        )
        yield ("th100-psm6-pad60", padded, "6")
    except Exception as exc:  # noqa: BLE001 - preprocessing is best-effort (Node parity)
        logger.warning("[MS4-OCR] Prétraitement d'image indisponible, OCR brut conservé : %s", exc)


def recognize_date_from_image_buffer(
    image_buffer: bytes,
    *,
    timeout_seconds: float | None = None,
) -> dict[str, Any]:
    """Run Tesseract over an image until a trustworthy expiry date is found or timeout hits."""
    threshold = float(getattr(settings, "OCR_CONFIDENCE_THRESHOLD", 0.7))
    budget = (
        float(timeout_seconds)
        if timeout_seconds is not None
        else float(getattr(settings, "OCR_TIMEOUT_SECONDS", 5.0))
    )
    deadline = time.monotonic() + max(0.5, budget)
    attempts: list[dict[str, Any]] = []
    timed_out = False

    def is_satisfied(attempt: dict[str, Any]) -> bool:
        evaluated = attempt_date_confidence(attempt)
        return evaluated["extractedDate"] is not None and evaluated["confidence"] >= threshold

    def run_pipeline(lang: str, label_prefix: str) -> None:
        nonlocal timed_out
        first = True
        for label, image, psm in _preprocess_variants(image_buffer):
            if not first and best_satisfied():
                break
            remaining = deadline - time.monotonic()
            if remaining <= 0.2:
                timed_out = True
                break
            try:
                result = _run_tesseract(image, lang=lang, psm=psm, timeout=min(3.5, remaining))
            except (RuntimeError, TimeoutError) as exc:
                if "timeout" in str(exc).lower() or isinstance(exc, TimeoutError):
                    timed_out = True
                    logger.warning("[MS4-OCR] Délai Tesseract atteint (%s%s): %s", label_prefix, label, exc)
                    break
                raise
            attempt = {"label": f"{label_prefix}{label}", **result}
            attempts.append(attempt)
            first = False
            if is_satisfied(attempt):
                break

    def best_satisfied() -> bool:
        best = select_best_ocr_attempt(attempts)
        return bool(best and best["extractedDate"] and best["confidence"] >= threshold)

    with _ocr_lock:
        run_pipeline("fra+eng", "")

        # Arabic fallback: only when the Latin pipeline found no date at all and time remains.
        if (
            not timed_out
            and (deadline - time.monotonic()) > 0.5
            and not (select_best_ocr_attempt(attempts) or {}).get("extractedDate")
        ):
            try:
                run_pipeline("ara+eng", "ara-")
            except Exception as exc:  # noqa: BLE001
                logger.warning("[MS4-OCR] Worker arabe indisponible, revue manuelle conservée : %s", exc)

    best = select_best_ocr_attempt(attempts)
    return {
        "rawOcrText": (best or {}).get("text") or "",
        "confidence": (best or {}).get("confidence", 0),
        "extractedDate": (best or {}).get("extractedDate"),
        "timedOut": timed_out,
        "attempts": [
            {
                "label": a["label"],
                "text": a["text"],
                **attempt_date_confidence(a),
            }
            for a in attempts
        ],
    }


def verify_offer_date_image(
    *,
    photo_url: str | None,
    typed_date: str,
    image_bytes: bytes | None = None,
    timeout_seconds: float | None = None,
) -> dict[str, Any]:
    """Download an expiry date image and run OCR + date comparison (<= 5s budget)."""
    normalized_typed = normalize_typed_date(typed_date)

    if not photo_url and not image_bytes:
        return {
            "result": "UNCERTAIN",
            "status": "MANUAL_REVIEW",
            "extractedDate": None,
            "typedDate": normalized_typed,
            "confidence": 0,
            "rawOcrText": "",
            "timedOut": False,
        }

    try:
        image_buffer = image_bytes if image_bytes else fetch_image_buffer(photo_url or "")
        recognized = recognize_date_from_image_buffer(
            image_buffer,
            timeout_seconds=timeout_seconds,
        )
        outcome = evaluate_expiry_date(
            typed_date=normalized_typed,
            extracted_date=recognized["extractedDate"],
            confidence=recognized["confidence"],
        )
        if recognized.get("timedOut") and outcome.get("status") != "AUTO_DECIDED":
            return {
                "result": "UNCERTAIN",
                "status": "MANUAL_REVIEW",
                "extractedDate": outcome.get("extractedDate"),
                "typedDate": normalized_typed,
                "confidence": outcome.get("confidence", 0),
                "rawOcrText": recognized["rawOcrText"],
                "timedOut": True,
            }
        return {
            **outcome,
            "rawOcrText": recognized["rawOcrText"],
            "timedOut": bool(recognized.get("timedOut")),
        }
    except Exception as exc:  # noqa: BLE001 - any failure falls back to manual review
        logger.warning(
            "[MS4-OCR] Analyse impossible pour %s, envoi en file manuelle: %s",
            photo_url,
            exc,
        )
        return {
            "result": "UNCERTAIN",
            "status": "MANUAL_REVIEW",
            "extractedDate": None,
            "typedDate": normalized_typed,
            "confidence": 0,
            "rawOcrText": "",
            "timedOut": False,
        }
