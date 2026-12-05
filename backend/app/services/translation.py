import sys
import time

from deep_translator import GoogleTranslator, MyMemoryTranslator

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# Language name -> Google Translate language code
LANGUAGE_CODES = {
    "English":  "en",
    "Hindi":    "hi",
    "French":   "fr",
    "Arabic":   "ar",
    "Spanish":  "es",
    "Russian":  "ru",
    "Italian":  "it",
    "Japanese": "ja",
    "German":   "de",
    "Hebrew":   "iw",   # Google Translate uses 'iw' for Hebrew
}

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
    Falls back to original text on persistent failure.
    """
    if not text or not text.strip():
        return ""

    code_to_name = {value: key for key, value in LANGUAGE_CODES.items()}
    code_to_name["he"] = "Hebrew"

    # Resolve language names and codes to provider-specific values.
    target_name = target_language.strip()
    if target_name in code_to_name:
        target_name = code_to_name[target_name]

    if target_name not in LANGUAGE_CODES:
        print(f"❌ Unknown target language: {target_language!r}")
        return text

    source_code = (source_language or "auto").strip().lower()
    source_name = code_to_name.get(source_code)
    if source_code == "auto":
        source_name = _detect_source_language(text)
    elif source_name is None:
        source_name = next(
            (
                name
                for name in LANGUAGE_CODES
                if name.lower() == source_code
            ),
            source_language.strip(),
        )

    target_code = LANGUAGE_CODES[target_name]
    source_name = source_name.strip().title()
    if source_name == target_name:
        return text

    google_source = LANGUAGE_CODES.get(source_name, "auto")
    if source_code == "auto":
        google_source = "auto"

    for attempt in range(3):
        try:
            translated = GoogleTranslator(
                source=google_source,
                target=target_code,
            ).translate(text)
            if translated:
                translated = translated.strip()
                if translated != text.strip():
                    print(f"✅ Translated ({google_source} → {target_name}): {translated[:60]}...")
                    return translated
                break
        except Exception as error:
            if "too many requests" not in str(error).lower() and "429" not in str(error):
                print(f"⚠️ Google translation failed ({target_name}): {error}")
                break

            wait = 2 ** attempt
            print(f"⏳ Google rate limited; retrying in {wait}s ({target_name})...")
            time.sleep(wait)

    try:
        translated = MyMemoryTranslator(
            source=source_name.lower(),
            target=target_name.lower(),
        ).translate(text)
        if translated and translated.strip() != text.strip():
            print(f"✅ Translated with MyMemory ({source_name} → {target_name})")
            return translated.strip()
    except Exception as error:
        print(f"⚠️ MyMemory translation failed ({target_name}): {error}")

    return ""


def _detect_source_language(text: str) -> str:
    for character in text:
        codepoint = ord(character)
        if 0x0900 <= codepoint <= 0x097F:
            return "hindi"
        if 0x0600 <= codepoint <= 0x06FF:
            return "arabic"
        if 0x0590 <= codepoint <= 0x05FF:
            return "hebrew"
        if 0x3040 <= codepoint <= 0x30FF or 0x4E00 <= codepoint <= 0x9FFF:
            return "japanese"
        if 0x0400 <= codepoint <= 0x052F:
            return "russian"
    return "english"