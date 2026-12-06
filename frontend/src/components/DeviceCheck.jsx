import { useEffect, useRef, useState } from "react";
import { LANGUAGE_CODES } from "../data/portalData";
import { findSpeechVoice } from "../services/tts";

const GREETINGS = {
  en: "Welcome to the meeting.", hi: "बैठक में आपका स्वागत है।",
  fr: "Bienvenue à la réunion.", ar: "مرحبًا بكم في الاجتماع.",
  es: "Bienvenidos a la reunión.", ru: "Добро пожаловать на встречу.",
  it: "Benvenuti alla riunione.", ja: "会議へようこそ。",
  de: "Willkommen zur Besprechung.", he: "ברוכים הבאים לפגישה.",
};

export default function DeviceCheck({ languageCode = "en", allowExternal = true }) {
  const [language, setLanguage] = useState(languageCode);
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const active = useRef(true);
  const release = useRef(null);
  const sound = useRef(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      release.current?.();
      if (sound.current) window.speechSynthesis?.cancel();
    };
  }, []);

  const checkMicrophone = async () => {
    setMessage("Speak briefly to check your microphone.");
    setChecking(true);
    let stream;
    let audio;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) return;
      audio = new AudioContext();
      release.current = () => {
        stream.getTracks().forEach(track => track.stop());
        if (audio.state !== "closed") void audio.close().catch(() => {});
      };
      await audio.resume();
      const analyzer = audio.createAnalyser();
      audio.createMediaStreamSource(stream).connect(analyzer);
      const samples = new Float32Array(analyzer.fftSize);
      let signal = false;
      for (let read = 0; active.current && read < 8; read += 1) {
        await new Promise(resolve => setTimeout(resolve, 120));
        analyzer.getFloatTimeDomainData(samples);
        if (samples.some(sample => Math.abs(sample) > .02)) signal = true;
      }
      if (active.current) setMessage(signal ? "Microphone signal detected." : "No microphone signal detected. Check your input or try speaking louder.");
    } catch {
      if (active.current) setMessage("Microphone unavailable. Check your browser permission and selected input.");
    } finally {
      stream?.getTracks().forEach(track => track.stop());
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
      release.current = null;
      if (active.current) setChecking(false);
    }
  };

  const checkVoice = () => {
    const engine = window.speechSynthesis;
    const available = engine?.getVoices() || [];
    const voice = findSpeechVoice(allowExternal ? available : available.filter(item => item.localService), language);
    if (!voice) {
      setMessage("A voice for this language is unavailable. You can use the written translations.");
      return;
    }
    engine.cancel();
    const utterance = new SpeechSynthesisUtterance(GREETINGS[language]);
    sound.current = utterance;
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onend = () => {
      sound.current = null;
      if (active.current) setMessage("Voice sample played.");
    };
    utterance.onerror = () => {
      sound.current = null;
      if (active.current) setMessage("The voice sample could not play. You can use the written translations.");
    };
    setMessage("Playing the voice sample…");
    engine.speak(utterance);
  };

  return (
    <details className="dip-device-check">
      <summary>Check microphone and playback</summary>
      <div className="dip-meeting-actions">
        <button type="button" className="dip-button dip-button-outline" onClick={checkMicrophone} disabled={checking}>Test microphone</button>
        <label>Playback language <select value={language} onChange={event => setLanguage(event.target.value)}>
          {Object.entries(LANGUAGE_CODES).map(([name, code]) => <option value={code} key={code}>{name}</option>)}
        </select></label>
        <button type="button" className="dip-button dip-button-outline" onClick={checkVoice}>Play sample</button>
      </div>
      <p className="dip-feed-date">The microphone check measures the signal on this device.</p>
      {message && <p className="dip-status" role="status">{message}</p>}
    </details>
  );
}
