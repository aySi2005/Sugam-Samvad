import { useRef, useState } from "react";
import { INPUT_LANGUAGE_NAMES } from "../data/portalData";
import { findSpeechVoice } from "../services/tts";

export function useSpeechSynthesis() {
  const [speaking, setSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState("");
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
    const voices = window.speechSynthesis.getVoices();
    const voice = findSpeechVoice(voices, languageCode);

    if (!voice) {
      setSpeechError(`This device has no voice for ${INPUT_LANGUAGE_NAMES[languageCode] || languageCode}.`);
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

    utterance.onstart = () => {
      setSpeaking(true);
    };

    utterance.onend = () => {
      setTimeout(() => {
        playNextSpeech();
      }, 150);
    };

    utterance.onerror = event => {
      if (event.error !== "canceled" && event.error !== "interrupted") {
        setSpeechError("The browser could not play the selected voice.");
      }
      setTimeout(() => {
        playNextSpeech();
      }, 150);
    };

    window.speechSynthesis.speak(utterance);
  };

  const speakTranslation = (text, languageCode) => {
    if (!text) return;
    if (!window.speechSynthesis) {
      setSpeechError("Speech playback is unavailable in this browser.");
      return;
    }

    setSpeechError("");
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
    setSpeechError("");
  };

  return { speaking, speechError, speakTranslation, stopSpeaking };
}
