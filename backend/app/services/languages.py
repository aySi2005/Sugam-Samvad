LANGUAGE_NAMES = {
    "en": "English",
    "hi": "Hindi",
    "fr": "French",
    "ar": "Arabic",
    "es": "Spanish",
    "ru": "Russian",
    "it": "Italian",
    "ja": "Japanese",
    "de": "German",
    "he": "Hebrew",
}

LANGUAGE_CODES = {name.lower(): code for code, name in LANGUAGE_NAMES.items()}
LANGUAGE_CODES["iw"] = "he"
