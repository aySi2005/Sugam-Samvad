import re
import unicodedata

from app.services.languages import LANGUAGE_CODES
from app.services.risk_detector import AMBIGUOUS_TERMS


FINDING_RULES = (
    (
        "diplomatic", "Diplomatic ambiguity", "ambiguous_terms",
        "The wording leaves a diplomatic action, commitment or deadline open.",
        "The audience could hear a general expectation, diplomatic pressure or a request for formal action.",
        "Name the intended action, the responsible party and any agreed deadline.",
    ),
    (
        "linguistic", "Linguistic ambiguity", "uncertainty_terms",
        "A reference, qualifier or modal expression limits precision.",
        "A listener may infer a different actor or read the wording as a condition, preference or commitment.",
        "Name the referenced party and specify the condition or timeframe.",
    ),
    (
        "attribution", "Attribution risk", "attribution_terms",
        "The wording may leave the source or the responsible party unclear.",
        "A listener could attribute a reported claim to the speaker or to another delegation.",
        "Identify who made the claim and who is expected to act.",
    ),
    (
        "escalatory", "Escalatory language", "escalatory_terms",
        "The wording matches an expression associated with escalation.",
        "It could be received as a warning, an ultimatum or an increased commitment to respond.",
        "Confirm the intended level of urgency and specify the conditions of any response.",
    ),
    (
        "contextual", "Contextual misinterpretation", "context",
        "The wording refers to actors, measures or expectations that may depend on earlier discussion.",
        "An audience without the preceding discussion may assign a different actor, action or level of commitment.",
        "Identify the earlier statement or agreement and define the actor’s role.",
    ),
)

CONTEXT_TERMS = re.compile(
    r"\b(?:as discussed|as agreed|those measures|these measures|this matter|"
    r"the concerned parties|the other side|the situation|appropriate action)\b",
    re.IGNORECASE,
)
GENERAL_REFERENCES = frozenset(AMBIGUOUS_TERMS["pronouns"] + AMBIGUOUS_TERMS["demonstratives"])

NUMERIC_TOKENS = re.compile(r"\d+(?:[.,]\d+)*(?:\s*%)?")
NUMERIC_PUNCTUATION = str.maketrans({"٫": ".", "٬": ",", "٪": "%"})

MODALITY_TERMS = {
    "en": (("might", "could", "may consider", "subject to"), ("must", "shall", "required to", "commit to")),
    "hi": (("शायद", "संभवतः", "हो सकता है"), ("अनिवार्य", "करना होगा", "प्रतिबद्ध हैं")),
    "fr": (("pourrait", "pourrions", "sous réserve"), ("doit", "devons", "s’engage", "s'engage")),
    "ar": (("ربما", "قد", "من المحتمل"), ("يجب", "يتعين", "نلتزم")),
    "es": (("quizá", "podría", "podríamos"), ("debe", "debemos", "nos comprometemos")),
    "ru": (("возможно", "могли бы", "при условии"), ("обязан", "должны", "обязуемся")),
    "it": (("forse", "potrebbe", "potremmo"), ("deve", "dobbiamo", "ci impegniamo")),
    "ja": (("かもしれない", "可能性がある"), ("義務がある", "しなければならない")),
    "de": (("vielleicht", "könnte", "könnten"), ("muss", "müssen", "verpflichten uns")),
    "he": (("אולי", "ייתכן", "עשוי"), ("חייב", "חייבים", "מתחייבים")),
}


def _numbers(text: str) -> set[str]:
    normalized = unicodedata.normalize("NFKC", text).translate(NUMERIC_PUNCTUATION)
    normalized = "".join(str(unicodedata.decimal(char)) if char.isdecimal() else char for char in normalized)
    return {part.replace(" ", "") for part in NUMERIC_TOKENS.findall(normalized)}


def _modality(text: str, code: str) -> dict[str, list[str]]:
    terms = MODALITY_TERMS.get(code)
    if not terms:
        return {}
    matched = {}
    for label, expressions in zip(("Tentative", "Obligation or commitment"), terms):
        pattern = "|".join(re.escape(term) for term in expressions)
        if code != "ja":
            pattern = rf"(?<!\w)(?:{pattern})(?!\w)"
        matches = re.findall(pattern, text, re.IGNORECASE)
        if matches:
            matched[label] = list(dict.fromkeys(matches))
    return matched


def compare_translations(transcript: str, translations: dict[str, str], source_language: str) -> list[dict]:
    source = _numbers(transcript)
    source_modality = _modality(transcript, source_language)
    comparisons = []
    for language, text in translations.items():
        if not text or not text.strip():
            continue
        target = _numbers(text)
        missing = sorted(source - target)
        added = sorted(target - source)
        code = LANGUAGE_CODES.get(language.lower(), language.lower())
        target_modality = _modality(text, code)
        modality_conflict = bool(source_modality and target_modality and source_modality.keys().isdisjoint(target_modality))
        comparisons.append({
            "language": language,
            "text": text,
            "missingNumbers": missing,
            "addedNumbers": added,
            "sourceModality": source_modality if modality_conflict else {},
            "targetModality": target_modality if modality_conflict else {},
            "flagged": bool(missing or added or modality_conflict),
        })
    return comparisons


def build_statement_review(
    transcript: str,
    translations: dict[str, str],
    risk: dict,
    source_language: str,
    context: dict | None = None,
) -> dict:
    comparisons = compare_translations(transcript, translations, source_language)
    differences = [comparison for comparison in comparisons if comparison["flagged"]]
    ambiguous_terms = risk.get("ambiguous_terms", [])
    wording = {
        "diplomatic": [term for term in ambiguous_terms if term not in GENERAL_REFERENCES],
        "linguistic": risk.get("uncertainty_terms", []) + [term for term in ambiguous_terms if term in GENERAL_REFERENCES],
        "contextual": CONTEXT_TERMS.findall(transcript),
    }
    findings = []
    for key, title, field, explanation, interpretation, clarification in FINDING_RULES:
        terms = list(dict.fromkeys(wording.get(key, risk.get(field, []))))
        level = "high" if terms and key == "escalatory" and risk.get("risk_level") == "high" else "medium"
        findings.append({
            "id": key,
            "title": title,
            "terms": terms,
            "level": level if terms else "clear",
            "explanation": explanation,
            "interpretation": interpretation,
            "clarification": clarification,
            "basis": "Source wording" if terms else "No matching source-language rule",
        })

    findings.insert(2, {
        "id": "translation",
        "title": "Translation uncertainty",
        "terms": sorted({
            token for difference in differences
            for token in (
                difference["missingNumbers"] + difference["addedNumbers"] +
                [term for terms in difference["sourceModality"].values() for term in terms]
            )
        }),
        "level": "medium" if differences else ("clear" if comparisons else "unassessed"),
        "explanation": "A number or an expression of certainty or obligation differs between the texts.",
        "interpretation": "The reader could infer a different quantity or a stronger commitment. Formatting and wording conventions may also account for a difference.",
        "clarification": "Confirm the intended amount and level of commitment against the original statement.",
        "basis": "Numeric and wording comparison" if comparisons else "Translation unavailable",
    })

    context = context or {}
    context_checks = [
        {
            "title": "Speaker and audience",
            "input": context.get("participants"),
            "question": "Would a named delegate hear this wording as a commitment by the institution or as the speaker’s expectation?",
        },
        {
            "title": "Relationship and geopolitical setting",
            "input": context.get("relationship"),
            "question": "Could current relations or related events cause a recipient to hear a routine request as a warning or policy change?",
        },
        {
            "title": "Prior statements and diplomatic terminology",
            "input": context.get("prior_statements"),
            "question": "Did a previous statement define the action, timeline or formal terms being referenced here?",
        },
        {
            "title": "Cultural and linguistic reading",
            "input": None,
            "question": "Would the translated degree of formality or certainty convey the same intent to the target audience?",
        },
    ]
    return {
        "sourceLanguage": source_language,
        "findings": findings,
        "comparisons": comparisons,
        "contextChecks": context_checks,
        "coverage": "The main wording rules focus on English. Translation checks compare numbers and selected expressions of obligation and uncertainty.",
    }
