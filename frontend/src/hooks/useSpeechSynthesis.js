import { useRef, useState } from "react";

const SPEECH_LANGUAGE_CODES = {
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

export function useSpeechSynthesis() {
  const [speaking, setSpeaking] = useState(false);
  const speechQueueRef = useRef([]);
  const speechPlayingRef = useRef(false);

  const playNextSpeech = () => {
    if (!window.speechSynthesis) {
      return;
    }

    if (speechQueueRef.current.length === 0) {
      speechPlayingRef.current = false;
      setSpeaking(false);
      return;
    }

    const nextSpeech = speechQueueRef.current.shift();
    const { text, languageCode } = nextSpeech;
    const targetLanguage = SPEECH_LANGUAGE_CODES[languageCode];
    const voices = window.speechSynthesis.getVoices();
    const voice = voices.find(candidate => candidate.lang === targetLanguage) ||
      voices.find(candidate => candidate.lang && candidate.lang.startsWith(languageCode));

    if (!voice) {
      console.warn(`⚠️ No TTS voice available for ${languageCode}`);
      playNextSpeech();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = 0.95;
    utterance.pitch = 1;
    utterance.volume = 1;

    speechPlayingRef.current = true;
    setSpeaking(true);

    console.log("🔊 Speaking:", languageCode, voice.name, text);

    utterance.onstart = () => {
      setSpeaking(true);
    };

    utterance.onend = () => {
      console.log("✅ Speech finished");
      setTimeout(() => {
        playNextSpeech();
      }, 150);
    };

    utterance.onerror = () => {
      console.warn("⚠️ Speech error");
      setTimeout(() => {
        playNextSpeech();
      }, 150);
    };

    window.speechSynthesis.speak(utterance);
  };

  const speakTranslation = (text, languageCode) => {
    if (!text || !window.speechSynthesis) {
      return;
    }

    speechQueueRef.current.push({ text, languageCode });
    if (speechPlayingRef.current) {
      return;
    }

    playNextSpeech();
  };

  const stopSpeaking = () => {
    speechQueueRef.current = [];
    speechPlayingRef.current = false;

    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    setSpeaking(false);
  };

  return { speaking, speakTranslation, stopSpeaking };
}