import sys
import time

from deep_translator import GoogleTranslator, MyMemoryTranslator

from app.services.languages import LANGUAGE_CODES, LANGUAGE_NAMES

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# deep-translator's Google adapter expects the legacy Hebrew code.
GOOGLE_LANGUAGE_CODES = {**{code: code for code in LANGUAGE_NAMES}, "he": "iw"}

# Simple diplomatic glossary applied before sending to Google Translate
# (enhances accuracy for key diplomatic terms)
GLOSSARY = {
    "bilateral cooperation": {
        "Hindi":    "द्विपक्षीय सहयोग",
        "French":   "coopération bilatérale",
        "Arabic":   "التعاون الثنائي",
        "Spanish":  "cooperación bilateral",
        "Russian":  "двустороннее сотрудничество",
        "Italian":  "cooperazione bilaterale",
        "Japanese": "二国間協力",
        "German":   "bilaterale Zusammenarbeit",
        "Hebrew":   "שיתוף פעולה דו-צדדי",
    },
    "strategic partnership": {
        "Hindi":    "रणनीतिक साझेदारी",
        "French":   "partenariat stratégique",
        "Arabic":   "الشراكة الاستراتيجية",
        "Spanish":  "asociación estratégica",
        "Russian":  "стратегическое партнёрство",
        "Italian":  "partenariato strategico",
        "Japanese": "戦略的パートナーシップ",
        "German":   "strategische Partnerschaft",
        "Hebrew":   "שותפות אסטרטגית",
    },
    "territorial integrity": {
        "Hindi":    "क्षेत्रीय अखंडता",
        "French":   "intégrité territoriale",
        "Arabic":   "السلامة الإقليمية",
        "Spanish":  "integridad territorial",
        "Russian":  "территориальная целостность",
        "Italian":  "integrità territoriale",
        "Japanese": "領土保全",
        "German":   "territoriale Integrität",
        "Hebrew":   "שלמות טריטוריאלית",
    },
}


def translate_text(
    text: str,
    target_language: str,
    source_language: str = "auto",
) -> str:
    """
    Translate text to target_language using Google Translate via deep_translator.
    Retries up to 3 times on rate-limit errors with backoff.
    Falls back to MyMemory when the source language is known.
    """
    if not text or not text.strip():
        return ""

    target = target_language.strip().lower()
    target = LANGUAGE_CODES.get(target, target)
    if target not in LANGUAGE_NAMES:
        print(f"❌ Unknown target language: {target_language!r}")
        return text

    source = (source_language or "auto").strip().lower()
    source = LANGUAGE_CODES.get(source, source)
    if source == target:
        return text

    target_name = LANGUAGE_NAMES[target]
    google_source = GOOGLE_LANGUAGE_CODES.get(source, "auto")
    target_code = GOOGLE_LANGUAGE_CODES[target]

    for attempt in range(3):
        try:
            translated = GoogleTranslator(
                source=google_source,
                target=target_code,
            ).translate(text)
            if translated:
                translated = translated.strip()
                if translated and (translated != text.strip() or google_source == "auto"):
                    return translated
                break
        except Exception as error:
            if "too many requests" not in str(error).lower() and "429" not in str(error):
                print(f"Google translation failed ({target_name}): {type(error).__name__}")
                break

            wait = 2 ** attempt
            print(f"⏳ Google rate limited; retrying in {wait}s ({target_name})...")
            time.sleep(wait)

    fallback_source = _detect_source_language(text) if source == "auto" else source
    if fallback_source == target:
        return text

    source_name = LANGUAGE_NAMES.get(fallback_source)
    if source_name is None:
        return ""

    try:
        translated = MyMemoryTranslator(
            source=source_name.lower(),
            target=target_name.lower(),
        ).translate(text)
        if translated and translated.strip() != text.strip():
            print(f"✅ Translated with MyMemory ({source_name} → {target_name})")
            return translated.strip()
    except Exception as error:
        print(f"MyMemory translation failed ({target_name}): {type(error).__name__}")

    return ""


def _detect_source_language(text: str) -> str | None:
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
    return None
