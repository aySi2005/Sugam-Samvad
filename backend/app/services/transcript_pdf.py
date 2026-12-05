from pathlib import Path

from fpdf import FPDF

LANGUAGE_CODES = {
    "english": "en",
    "hindi": "hi",
    "french": "fr",
    "arabic": "ar",
    "spanish": "es",
    "russian": "ru",
    "italian": "it",
    "japanese": "ja",
    "german": "de",
    "hebrew": "he",
}

FONT_CANDIDATES = {
    "en": (
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ),
    "hi": (
        "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
        r"C:\Windows\Fonts\Nirmala.ttc",
    ),
    "ar": (
        "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ),
    "he": (
        "/usr/share/fonts/truetype/noto/NotoSansHebrew-Regular.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ),
    "ja": (
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        r"C:\Windows\Fonts\msgothic.ttc",
    ),
    "ru": (
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ),
}

SHAPING = {
    "en": ("ltr", "Latn", "en"),
    "hi": ("ltr", "Deva", "hi"),
    "ar": ("rtl", "Arab", "ar"),
    "he": ("rtl", "Hebr", "he"),
    "ja": ("ltr", "Hani", "ja"),
    "ru": ("ltr", "Cyrl", "ru"),
}


def _language_code(language: str | None) -> str:
    normalized = (language or "en").strip().lower()
    return LANGUAGE_CODES.get(normalized, normalized if len(normalized) == 2 else "en")


def _detect_language(text: str, fallback: str) -> str:
    for character in text:
        codepoint = ord(character)
        if 0x0900 <= codepoint <= 0x097F:
            return "hi"
        if 0x0600 <= codepoint <= 0x06FF:
            return "ar"
        if 0x0590 <= codepoint <= 0x05FF:
            return "he"
        if 0x3040 <= codepoint <= 0x30FF or 0x4E00 <= codepoint <= 0x9FFF:
            return "ja"
        if 0x0400 <= codepoint <= 0x052F:
            return "ru"
    return _language_code(fallback)


def _font_path(language_code: str) -> Path:
    candidates = FONT_CANDIDATES.get(language_code, FONT_CANDIDATES["en"])
    for candidate in candidates:
        path = Path(candidate)
        if path.is_file():
            return path
    raise FileNotFoundError(
        f"No PDF font installed for language '{language_code}'. "
        "Install Noto fonts or set up the matching system font."
    )


def _set_font(pdf: FPDF, language_code: str, size: int) -> None:
    font_name = f"Transcript{language_code.upper()}"
    if font_name.lower() not in pdf.fonts:
        pdf.add_font(font_name, fname=str(_font_path(language_code)))

    pdf.set_font(font_name, size=size)
    direction, script, shaping_language = SHAPING.get(
        language_code,
        SHAPING["en"],
    )
    pdf.set_text_shaping(
        use_shaping_engine=True,
        direction=direction,
        script=script,
        language=shaping_language,
    )


def _write_text(pdf: FPDF, language_code: str, size: int, line_height: int, text: str) -> None:
    _set_font(pdf, language_code, size)
    pdf.set_x(pdf.l_margin)
    pdf.multi_cell(
        pdf.epw,
        line_height,
        text,
        new_x="LMARGIN",
        new_y="NEXT",
    )


def create_transcript_pdf(
    title: str,
    source_language: str,
    target_languages: list[str],
    segments: list[dict],
    created_at: str,
    duration_seconds: int,
) -> bytes:
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.set_title(title)
    pdf.set_author("Sugam Samvaad")
    pdf.add_page()

    _write_text(pdf, "en", 18, 10, title)
    pdf.ln(2)

    metadata = (
        f"Source language: {source_language}    "
        f"Target languages: {', '.join(target_languages) or 'None'}\n"
        f"Created: {created_at}    Duration: {duration_seconds} seconds\n"
        f"Finalized utterances: {len(segments)}"
    )
    _write_text(pdf, "en", 10, 6, metadata)
    pdf.ln(5)

    for index, segment in enumerate(segments, start=1):
        transcript = str(segment.get("transcript") or "").strip()
        if not transcript:
            continue

        text_language = _detect_language(
            transcript,
            segment.get("sourceLanguage") or source_language,
        )
        _write_text(pdf, "en", 10, 6, f"{index}. Original transcript")
        _write_text(pdf, text_language, 11, 7, transcript)

        translations = segment.get("translations") or {}
        for language, translation in translations.items():
            if not translation:
                continue
            translation_language = _language_code(language)
            _write_text(pdf, "en", 9, 5, f"Translation: {language}")
            _write_text(pdf, translation_language, 10, 6, str(translation))

        pdf.ln(4)

    return bytes(pdf.output())
