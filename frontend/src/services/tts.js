import { LANGUAGE_CODES } from "../data/portalData.js";

export const SPEECH_LANGUAGE_CODES = {
  en: "en-US",
  hi: "hi-IN",
  fr: "fr-FR",
  ar: "ar-SA",
  es: "es-ES",
  ru: "ru-RU",
  it: "it-IT",
  ja: "ja-JP",
  de: "de-DE",
  he: "he-IL",
};

export function findSpeechVoice(voices, languageCode) {
  const locale = SPEECH_LANGUAGE_CODES[languageCode]?.toLowerCase();
  if (!locale) return undefined;

  return voices.find(voice => voice.lang?.toLowerCase() === locale) ||
    voices.find(voice => {
      const code = voice.lang?.toLowerCase().split(/[-_]/)[0];
      return code === languageCode || (languageCode === "he" && code === "iw");
    });
}

export function speakText(text, language) {
  if (!text || !text.trim()) {
    return;
  }

  if (!("speechSynthesis" in window)) {
    console.error(
      "❌ Browser does not support Speech Synthesis"
    );
    return;
  }

  window.speechSynthesis.cancel();

  const utterance =
    new SpeechSynthesisUtterance(
      text
    );

  utterance.lang =
    SPEECH_LANGUAGE_CODES[LANGUAGE_CODES[language]] || "en-US";

  utterance.rate = 0.95;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;

  window.speechSynthesis.speak(
    utterance
  );
}


export function stopSpeaking() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}


export function getAvailableVoices() {
  if (!("speechSynthesis" in window)) {
    return [];
  }

  return window.speechSynthesis.getVoices();
}
