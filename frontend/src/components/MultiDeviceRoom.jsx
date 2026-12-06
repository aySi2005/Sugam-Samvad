import { useState, useEffect, useRef } from "react";
import { RTL_LANGUAGE_CODES } from "../data/portalData";
import { findSpeechVoice, SPEECH_LANGUAGE_CODES } from "../services/tts";
import { createSessionWebSocket } from "../services/websocket";
import RoomTools, { TranslationEditor } from "./RoomTools";
import { defaultRoomOptions } from "../data/roomOptions";

const LANGUAGE_META = {
  en: { name: "English", flag: "🇬🇧" },
  hi: { name: "Hindi", flag: "🇮🇳" },
  fr: { name: "French", flag: "🇫🇷" },
  ar: { name: "Arabic", flag: "🇸🇦" },
  es: { name: "Spanish", flag: "🇪🇸" },
  ru: { name: "Russian", flag: "🇷🇺" },
  it: { name: "Italian", flag: "🇮🇹" },
  ja: { name: "Japanese", flag: "🇯🇵" },
  de: { name: "German", flag: "🇩🇪" },
  he: { name: "Hebrew", flag: "🇮🇱" },
};

const SAMPLE_PHRASES = [
  {
    en: "We propose a bilateral trade agreement with a 15% tariff reduction.",
    hi: "हम 15% टैरिफ में कमी के साथ एक द्विपक्षीय व्यापार समझौते का प्रस्ताव करते हैं।",
    fr: "Nous proposons un accord commercial bilatéral avec une réduction tarifaire de 15%.",
    ar: "نقترح اتفاقية تجارية ثنائية مع خفض الرسوم الجمركية بنسبة 15٪.",
    es: "Proponemos un acuerdo comercial bilateral con una reducción arancelaria del 15%.",
    ru: "Мы предлагаем двустороннее торговое соглашение со снижением тарифов на 15%.",
    it: "Proponiamo un accordo commerciale bilaterale con una riduzione tariffaria del 15%.",
    ja: "15%の関税引き下げを伴う二国間貿易協定を提案します。",
    de: "Wir schlagen ein bilaterales Handelsabkommen mit einer Zollsenkung um 15 % vor.",
    he: "אנו מציעים הסכם סחר דו-צדדי עם הפחתת מכסים של 15%.",
  },
  {
    en: "We fully agree with this diplomatic proposal and support cooperation.",
    hi: "हम इस राजनयिक प्रस्ताव से पूरी तरह सहमत हैं और सहयोग का समर्थन करते हैं।",
    fr: "Nous sommes pleinement d'accord avec cette proposition diplomatique et soutenons la coopération.",
    ar: "نحن نتفق تمامًا مع هذا الاقتراح الدبلوماسي وندعم التعاون.",
    es: "Estamos totalmente de acuerdo con esta propuesta diplomática y apoyamos la cooperación.",
    ru: "Мы полностью согласны с этим дипломатическим предложением и поддерживаем сотрудничество.",
    it: "Siamo pienamente d'accordo con questa proposta diplomatica e sosteniamo la cooperazione.",
    ja: "私たちはこの外交提案に全面的に同意し、協力を支持します。",
    de: "Wir stimmen diesem diplomatischen Vorschlag voll und ganz zu und unterstützen die Zusammenarbeit.",
    he: "אנו מסכימים לחלוטין עם הצעה דיפלומטית זו ותומכים בשיתוף פעולה.",
  },
  {
    en: "This matter requires further bilateral review by our working delegation.",
    hi: "इस मामले में हमारे कार्य प्रतिनिधिमंडल द्वारा और द्विपक्षीय समीक्षा की आवश्यकता है।",
    fr: "Cette question nécessite un examen bilatéral approfondi par notre délégation de travail.",
    ar: "يتطلب هذا الأمر مزيدًا من المراجعة الثنائية من قبل وفد العمل لدينا.",
    es: "Este asunto requiere una mayor revisión bilateral por parte de nuestra delegación de trabajo.",
    ru: "Этот вопрос требует дальнейшего двустороннего рассмотрения нашей рабочей делегацией.",
    it: "Questa questione richiede un ulteriore riesame bilaterale da parte della nostra delegazione di lavoro.",
    ja: "この問題は、作業代表団によるさらなる二国間検討が必要です。",
    de: "Diese Angelegenheit bedarf einer weiteren bilateralen Prüfung durch unsere Arbeitsdelegation.",
    he: "עניין זה דורש בחינה דו-צדדית נוספת על ידי משלחת העבודה שלנו.",
  },
];

export default function MultiDeviceRoom({ session, participant, participantToken, account, onLeave }) {
  const [socketStatus, setSocketStatus] = useState("connecting");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState(null);
  const [roomState, setRoomState] = useState(() => ({ options: { ...defaultRoomOptions, ...session.roomOptions }, glossary: [], active: true }));
  const isHost = Boolean(account?.accessToken && account.id === session.creatorUserId);
  const stateRef = useRef(roomState);

  const [participants, setParticipants] = useState([]);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [autoTts, setAutoTts] = useState(true);
  const [showShareModal, setShowShareModal] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [speakingId, setSpeakingId] = useState(null);
  const [selectedOutputLanguage, setSelectedOutputLanguage] = useState(
    (participant?.participantLanguage || "en").toLowerCase()
  );

  const socketRef = useRef(null);
  const recognitionRef = useRef(null);
  const messagesEndRef = useRef(null);
  const autoTtsRef = useRef(autoTts);

  const myLanguageCode = (
    selectedOutputLanguage || participant?.participantLanguage || "en"
  ).toLowerCase();
  const myLanguageCodeRef = useRef(myLanguageCode);
  const myMeta = LANGUAGE_META[myLanguageCode] || LANGUAGE_META.en;

  const applyRoomState = state => {
    const options = { ...defaultRoomOptions, ...state.options };
    const next = { options, glossary: state.glossary || [], active: state.active };
    if (!next.active || !options.external_processing) recognitionRef.current?.abort();
    stateRef.current = next;
    setRoomState(next);
  };

  const applyCorrection = update => {
    setMessages(previous => previous.map(msg => {
      if (msg.id !== update.interpretationId || (msg.revision || 0) > update.revision) return msg;
      if (msg.targetLanguage !== update.targetLanguage) return { ...msg, revision: update.revision };
      return {
        ...msg, text: update.translation, textLanguage: update.targetLanguage, revision: update.revision,
        comparison: update.comparison, corrected: true, missing: false,
      };
    }));
  };

  const handleLanguageSwitch = (nextLang) => {
    const normalized = (nextLang || "en").toLowerCase();
    setSelectedOutputLanguage(normalized);
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      socketRef.current.send(
        JSON.stringify({
          type: "language_change",
          language: normalized,
          participantId: participant?.id,
        })
      );
    }
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    myLanguageCodeRef.current = myLanguageCode;
    autoTtsRef.current = autoTts;
  }, [myLanguageCode, autoTts]);

  // Speech synthesis for received translations
  const speakText = (text, langCode, msgId = null) => {
    if (!text || !window.speechSynthesis) return;
    setNotice("");

    window.speechSynthesis.cancel();

    const voiceCode = SPEECH_LANGUAGE_CODES[langCode] || "en-US";
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voiceCode;
    utterance.rate = 0.95;

    const allVoices = window.speechSynthesis.getVoices();
    const voices = stateRef.current.options.external_processing ? allVoices : allVoices.filter(voice => voice.localService);
    const voice = findSpeechVoice(voices, langCode);

    if (!voice) {
      setNotice("A voice for this language is unavailable. You can use the written translation.");
      return;
    }
    utterance.voice = voice;

    if (msgId) setSpeakingId(msgId);
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = event => {
      setSpeakingId(null);
      if (event.error !== "canceled" && event.error !== "interrupted") {
        setNotice("The browser could not play the selected voice.");
      }
    };

    window.speechSynthesis.speak(utterance);
  };

  // Setup WebSocket connection
  useEffect(() => {
    if (!session?.sessionCode || !participant?.id) return;

    let isSubscribed = true;
    let reconnectTimer = null;
    let retryCount = 0;
    let socket = null;

    const replaceHistory = history => {
      if (!Array.isArray(history)) return;
      const languageCode = myLanguageCodeRef.current;
      setMessages(history.map(item => {
        const targetText = item.translations?.[languageCode] || item.translations?.[LANGUAGE_META[languageCode]?.name];
        return {
          id: item.id, sender: item.participantName || "Participant",
          sourceLang: item.sourceLanguage || "auto", text: targetText || item.transcript,
          textLanguage: targetText ? languageCode : item.sourceLanguage,
          targetLanguage: languageCode, originalText: item.transcript, timestamp: item.createdAt,
          isSelf: item.participantId === participant.id, risk: item.riskAnalysis,
          saved: true, revision: item.revision, corrected: item.revision > 0,
          missing: !targetText && item.sourceLanguage !== languageCode,
        };
      }));
    };

    const connect = () => {
      if (!isSubscribed) return;
      setSocketStatus("connecting");

      socket = createSessionWebSocket(session.sessionCode, participant.id, {
        credential: participantToken,
        onMessage: event => {
          if (!isSubscribed) return;
          try {
            const data = JSON.parse(event.data);
            if (data.type === "session_connected") {
              retryCount = 0;
              setSocketStatus("connected");
              if (data.roomState) applyRoomState(data.roomState);
              if (data.activeParticipants) setParticipants(data.activeParticipants);
              replaceHistory(data.history);
            } else if (data.type === "room_settings") {
              applyRoomState(data);
              replaceHistory(data.history);
            } else if (data.type === "interpretation_corrected") {
              applyCorrection(data);
            } else if (data.type === "error") {
              setNotice("That room action could not be completed. Try again.");
            } else if (data.type === "participant_joined") {
              if (data.activeParticipants) {
                setParticipants(data.activeParticipants);
              }
            } else if (data.type === "participant_left") {
              if (data.activeParticipants) {
                setParticipants(data.activeParticipants);
              }
            } else if (data.type === "participant_updated") {
              if (data.activeParticipants) {
                setParticipants(data.activeParticipants);
              }
            } else if (data.type === "interpretation_received" || data.type === "translation_unavailable") {
              const isFromMe = data.from?.participantId === participant.id;
              const newMsg = {
                id: data.interpretationId,
                sender: data.from?.participantName || "Participant",
                sourceLang: data.from?.sourceLanguage || "auto",
                text: data.translation || data.originalTranscript,
                textLanguage: data.translation ? data.targetLanguage : data.from?.sourceLanguage,
                targetLanguage: data.targetLanguage,
                originalText: data.originalTranscript,
                timestamp: data.timestamp,
                isSelf: isFromMe, risk: data.riskAnalysis,
                saved: data.saved, revision: data.revision, comparison: data.comparison,
                missing: !data.translation,
              };
              setMessages(previous => [...previous.filter(msg => msg.id !== newMsg.id), newMsg]);
              if (data.translation && autoTtsRef.current && !isFromMe) speakText(newMsg.text, newMsg.textLanguage, newMsg.id);
            }
          } catch {
            setNotice("A room update could not be displayed.");
          }
        },
        onError: () => {
          if (!isSubscribed) return;
          setSocketStatus("error");
        },
        onClose: event => {
          if (!isSubscribed) return;
          if (event.code === 1008) {
            setSocketStatus("error");
            setNotice("Room access is unavailable. Join again if the room is still active.");
            return;
          }
          setSocketStatus("connecting");
          const delay = Math.min(30000, 1000 * 2 ** retryCount);
          retryCount = Math.min(retryCount + 1, 5);
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, delay);
        },
      });

      socketRef.current = socket;
    };

    reconnectTimer = setTimeout(connect, 0);

    // Keepalive ping every 25 seconds
    const pingInterval = setInterval(() => {
      const activeSocket = socketRef.current;
      if (activeSocket?.readyState === WebSocket.OPEN) {
        activeSocket.send(JSON.stringify({ type: "keep_alive" }));
      }
    }, 25000);

    return () => {
      isSubscribed = false;
      clearInterval(pingInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const activeSocket = socketRef.current;
      socketRef.current = null;
      if (activeSocket?.readyState === WebSocket.OPEN) activeSocket.close();
      if (activeSocket?.readyState === WebSocket.CONNECTING) activeSocket.onopen = () => activeSocket.close();
      recognitionRef.current?.abort();
    };
  }, [session?.sessionCode, participant?.id, participantToken]);

  // Setup Web Speech Recognition for live microphone input
  const toggleSpeechRecognition = () => {
    if (!stateRef.current.options.external_processing) {
      setNotice("Online speech recognition is off for this room. Enter text instead.");
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setNotice("Speech recognition is unavailable. Enter text instead.");
      return;
    }

    if (isListening) {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = SPEECH_LANGUAGE_CODES[myLanguageCode] || "en-US";

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        let finalTrans = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          finalTrans += event.results[i][0].transcript;
        }
        setInputText(finalTrans);
      };

      recognition.onerror = (err) => {
        if (err.error !== "aborted") setNotice("Speech recognition stopped. Check microphone permission or enter text.");
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setNotice("Speech recognition could not start. Enter text instead.");
      setIsListening(false);
    }
  };

  const handleSendMessage = (customText = null) => {
    const textToSend = (customText || inputText).trim();
    if (!textToSend) return;

    if (!roomState.active || socketStatus !== "connected" || socketRef.current?.readyState !== WebSocket.OPEN) {
      setNotice("The room is unavailable. Wait for the connection before sending.");
      return;
    }
    if (textToSend.length > 4500) {
      setNotice("Enter a statement of up to 4,500 characters.");
      return;
    }
    setNotice("");
    const payload = { type: "interpretation", transcript: textToSend, sourceLanguage: myLanguageCode };

    socketRef.current.send(JSON.stringify(payload));
    setInputText("");
  };

  const copySessionCode = async () => {
    try {
      await navigator.clipboard.writeText(session.sessionCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setNotice("Copy the session code shown in the room header.");
    }
  };

  return (
    <div className="multi-device-room">
      <style>{`
        .multi-device-room {
          max-width: 1300px;
          margin: 20px auto 40px;
          padding: 0 20px;
          font-family: inherit;
        }
        .room-header {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
          background: var(--dip-action);
          color: white;
          padding: 20px 24px;
          border-radius: 16px;
          box-shadow: 0 8px 24px rgba(41, 37, 31, 0.18);
        }
        .room-title-area h2 {
          margin: 0;
          font-size: 24px;
          font-weight: 700;
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .room-meta {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 12px;
          margin-top: 6px;
          font-size: 14px;
          opacity: 0.9;
        }
        .session-code-pill {
          background: rgba(255, 255, 255, 0.18);
          padding: 4px 10px;
          border-radius: 6px;
          font-family: monospace;
          font-weight: bold;
          letter-spacing: 0.05em;
        }
        .room-actions {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .btn-header {
          padding: 8px 16px;
          border-radius: 8px;
          border: 1px solid rgba(255, 255, 255, 0.3);
          background: rgba(255, 255, 255, 0.15);
          color: white;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
          transition: all 0.2s;
        }
        .btn-header:hover {
          background: rgba(255, 255, 255, 0.28);
        }
        .btn-leave {
          background: #e53e3e;
          border-color: #e53e3e;
        }
        .btn-leave:hover {
          background: #c53030;
        }
        .room-grid {
          display: grid;
          grid-template-columns: 280px minmax(0, 1fr);
          gap: 20px;
          margin-top: 20px;
        }
        @media (max-width: 900px) {
          .room-grid {
            grid-template-columns: minmax(0, 1fr);
          }
        }
        .participants-sidebar {
          background: var(--dip-paper);
          border: 1px solid var(--dip-rule);
          border-radius: 14px;
          padding: 18px;
          box-shadow: 0 4px 12px rgba(0,0,0,0.03);
          height: fit-content;
        }
        .sidebar-title {
          font-size: 15px;
          font-weight: 700;
          margin: 0 0 14px 0;
          color: var(--dip-ink);
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .participant-badge-count {
          background: var(--dip-news-ground);
          color: var(--dip-action);
          font-size: 12px;
          padding: 2px 8px;
          border-radius: 12px;
        }
        .participant-list {
          list-style: none;
          padding: 0;
          margin: 0;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .participant-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 10px;
          background: var(--dip-ground);
          border: 1px solid var(--dip-ground);
        }
        .participant-item.is-me {
          background: var(--dip-news-ground);
          border-color: var(--dip-rule);
        }
        .participant-flag {
          font-size: 20px;
        }
        .participant-info {
          flex: 1;
          min-width: 0;
        }
        .participant-name {
          font-size: 14px;
          font-weight: 600;
          color: var(--dip-ink);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .participant-lang {
          font-size: 12px;
          color: var(--dip-muted);
        }
        .room-main-panel {
          display: flex;
          flex-direction: column;
          background: var(--dip-paper);
          border: 1px solid var(--dip-rule);
          border-radius: 14px;
          box-shadow: 0 4px 12px rgba(0,0,0,0.03);
          min-height: 520px;
        }
        .feed-header {
          padding: 14px 20px;
          border-bottom: 1px solid var(--dip-ground);
          display: flex;
          justify-content: space-between;
          align-items: center;
          background: var(--dip-paper);
          border-top-left-radius: 14px;
          border-top-right-radius: 14px;
        }
        .feed-info {
          font-size: 13px;
          color: var(--dip-muted);
        }
        .feed-info strong {
          color: var(--dip-ink);
        }
        .feed-container {
          flex: 1;
          padding: 20px;
          overflow-y: auto;
          max-height: 480px;
          display: flex;
          flex-direction: column;
          gap: 16px;
          background: var(--dip-paper);
        }
        .message-bubble {
          max-width: 85%;
          padding: 14px 18px;
          border-radius: 14px;
          position: relative;
          box-shadow: 0 2px 6px rgba(0,0,0,0.04);
        }
        .translation-unavailable {
          align-self: center;
          max-width: 90%;
          padding: 8px 12px;
          border: 1px solid #f1d49b;
          border-radius: 6px;
          background: #fffaf0;
          color: #805b16;
          font-size: 12px;
        }
        .message-bubble.incoming {
          align-self: flex-start;
          background: var(--dip-paper);
          border: 1px solid var(--dip-rule);
        }
        .message-bubble.outgoing {
          align-self: flex-end;
          background: var(--dip-news-ground);
          border: 1px solid var(--dip-rule);
        }
        .msg-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 6px;
          gap: 12px;
        }
        .msg-sender {
          font-weight: 700;
          font-size: 13px;
          color: var(--dip-accent);
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .msg-time {
          font-size: 11px;
          color: var(--dip-muted);
        }
        .msg-text {
          font-size: 16px;
          line-height: 1.5;
          color: var(--dip-ink);
          font-weight: 500;
        }
        .msg-original {
          margin-top: 6px;
          font-size: 12px;
          color: var(--dip-muted);
          font-style: italic;
          border-top: 1px dashed var(--dip-rule);
          padding-top: 4px;
        }
        .msg-footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-top: 8px;
        }
        .btn-speak {
          border: 0;
          background: transparent;
          cursor: pointer;
          font-size: 14px;
          padding: 2px 6px;
          border-radius: 4px;
          color: var(--dip-accent);
        }
        .btn-speak:hover {
          background: var(--dip-ground);
        }
        .risk-badge {
          font-size: 10px;
          font-weight: bold;
          text-transform: uppercase;
          padding: 2px 6px;
          border-radius: 4px;
        }
        .risk-badge.high {
          background: #fed7d7;
          color: #c53030;
        }
        .risk-badge.low {
          background: #c6f6d5;
          color: #276749;
        }
        .room-controls {
          padding: 16px 20px;
          border-top: 1px solid var(--dip-ground);
          background: var(--dip-paper);
          border-bottom-left-radius: 14px;
          border-bottom-right-radius: 14px;
        }
        .quick-chips {
          display: flex;
          gap: 8px;
          overflow-x: auto;
          margin-bottom: 12px;
          padding-bottom: 4px;
        }
        .quick-chip {
          padding: 6px 12px;
          background: var(--dip-ground);
          border: 1px solid var(--dip-rule);
          border-radius: 20px;
          font-size: 12px;
          color: var(--dip-muted);
          white-space: nowrap;
          cursor: pointer;
          transition: all 0.2s;
        }
        .quick-chip:hover {
          background: var(--dip-rule);
          color: var(--dip-ink);
        }
        .input-row {
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .room-input {
          flex: 1;
          min-width: 0;
          padding: 12px 16px;
          border: 1px solid #cbd5e0;
          border-radius: 10px;
          font-size: 15px;
          outline: none;
        }
        .room-input:focus {
          border-color: var(--dip-accent);
          box-shadow: 0 0 0 3px rgba(49, 130, 206, 0.15);
        }
        .btn-mic {
          width: 46px;
          flex: 0 0 46px;
          height: 46px;
          border-radius: 50%;
          border: 0;
          background: var(--dip-ground);
          color: var(--dip-ink);
          font-size: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
        }
        .btn-mic.recording {
          background: #e53e3e;
          color: white;
          animation: pulse 1.5s infinite;
        }
        .btn-send {
          padding: 12px 22px;
          background: var(--dip-action);
          color: white;
          border: 0;
          border-radius: 10px;
          font-weight: 600;
          font-size: 14px;
          cursor: pointer;
          transition: background 0.2s;
        }
        .btn-send:hover {
          background: var(--dip-action-hover);
        }
        @media (max-width: 550px) {
          .multi-device-room { padding-inline: 12px; }
          .room-header { padding-inline: 12px; }
          .room-controls { padding-inline: 10px; }
          .input-row { flex-wrap: wrap; }
          .room-input { flex-basis: calc(100% - 56px); }
          .quick-chip { min-width: 0; max-width: 100%; white-space: normal; }
        }
        @keyframes pulse {
          0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(229, 62, 62, 0.7); }
          70% { transform: scale(1.05); box-shadow: 0 0 0 10px rgba(229, 62, 62, 0); }
          100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(229, 62, 62, 0); }
        }
        .modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0,0,0,0.55);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 10000;
        }
        .share-modal {
          background: var(--dip-paper);
          border-radius: 16px;
          padding: 28px;
          width: min(440px, 92%);
          text-align: center;
          box-shadow: 0 20px 40px rgba(0,0,0,0.25);
        }
        .share-modal img {
          max-width: 220px;
          margin: 16px auto;
          border-radius: 8px;
          border: 1px solid var(--dip-rule);
        }
      `}</style>

      {/* Header */}
      <div className="room-header">
        <div className="room-title-area">
          <h2>
            <span>🌐</span> {session?.title || "Multi-Device Diplomatic Room"}
          </h2>
          <div className="room-meta">
            <span>Session Code:</span>
            <span className="session-code-pill">{session?.sessionCode}</span>
            <span>•</span>
            <span>
              Status:{" "}
              {socketStatus === "connected" ? (
                <span style={{ color: "#48bb78" }}>● Active</span>
              ) : socketStatus === "connecting" ? (
                <span style={{ color: "#ecc94b" }}>● Connecting...</span>
              ) : (
                <span style={{ color: "#f56565" }}>● Offline</span>
              )}
            </span>
          </div>
        </div>

        <div className="room-actions">
          <button className="btn-header" onClick={() => setShowShareModal(true)}>
            📱 Share / QR
          </button>
          <button className="btn-header btn-leave" onClick={onLeave}>
            Exit Session
          </button>
        </div>
      </div>

      {notice && <p className="dip-status" role="status">{notice}</p>}
      <RoomTools
        code={session.sessionCode}
        token={account?.accessToken}
        participantToken={participantToken}
        state={roomState}
        isHost={isHost}
        onState={applyRoomState}
        language={myLanguageCode}
      />
      {editor && <TranslationEditor
        key={editor.id}
        code={session.sessionCode}
        token={account?.accessToken}
        statement={editor}
        onClose={() => setEditor(null)}
        onSaved={update => { applyCorrection(update); setEditor(null); setNotice("Translation corrected."); }}
      />}

      {/* Main Grid */}
      <div className="room-grid">
        {/* Participants Sidebar */}
        <div className="participants-sidebar">
          <div className="sidebar-title">
            <span>Connected Devices</span>
            <span className="participant-badge-count">{participants.length || 1}</span>
          </div>

          <ul className="participant-list">
            {participants.length > 0 ? (
              participants.map((p) => {
                const pLang = (p.language || "en").toLowerCase();
                const pMeta = LANGUAGE_META[pLang] || LANGUAGE_META.en;
                const isMe = p.id === participant.id;
                return (
                  <li key={p.id || `${p.name}-${pLang}`} className={`participant-item ${isMe ? "is-me" : ""}`}>
                    <span className="participant-flag">{pMeta.flag}</span>
                    <div className="participant-info">
                      <div className="participant-name">
                        {p.name} {isMe && "(You)"}
                      </div>
                      <div className="participant-lang">
                        {pMeta.name} ({pLang.toUpperCase()})
                      </div>
                    </div>
                  </li>
                );
              })
            ) : (
              <li className="participant-item is-me">
                <span className="participant-flag">{myMeta.flag}</span>
                <div className="participant-info">
                  <div className="participant-name">{participant.participantName} (You)</div>
                  <div className="participant-lang">{myMeta.name}</div>
                </div>
              </li>
            )}
          </ul>

          <div style={{ marginTop: 24, paddingTop: 16, borderTop: "1px solid var(--dip-ground)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={autoTts}
                onChange={(e) => setAutoTts(e.target.checked)}
              />
              <span>🔊 Auto-Speak Incoming</span>
            </label>

            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dip-muted)", marginBottom: 8 }}>Listening / Output Language</div>
              <select
                value={selectedOutputLanguage}
                onChange={(e) => handleLanguageSwitch(e.target.value)}
                style={{ width: "100%", padding: "9px 10px", borderRadius: 8, border: "1px solid #cbd5e0" }}
              >
                {Object.entries(LANGUAGE_META).map(([code, meta]) => (
                  <option key={code} value={code}>{meta.name}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Live Interpretation Panel */}
        <div className="room-main-panel">
          <div className="feed-header">
            <div className="feed-info">
              Listening in <strong>{myMeta.flag} {myMeta.name}</strong> • Spoken text is automatically translated & broadcasted to other devices.
            </div>
          </div>

          <div className="feed-container">
            {messages.length === 0 ? (
              <div style={{ margin: "auto", textAlign: "center", color: "var(--dip-muted)" }}>
                <div style={{ fontSize: 40, marginBottom: 8 }}>🎙️</div>
                <div style={{ fontWeight: 600, fontSize: 16, color: "var(--dip-muted)" }}>Room is ready for interpretation</div>
                <div style={{ fontSize: 13, marginTop: 4 }}>
                  Speak or choose a diplomatic phrase below to broadcast to all participants in real-time.
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const sMeta = LANGUAGE_META[msg.sourceLang] || LANGUAGE_META.en;
                const isSpeaking = speakingId === msg.id;
                return (
                  <div id={"room-statement-" + msg.id} key={msg.id} className={`message-bubble ${msg.isSelf ? "outgoing" : "incoming"}`}>
                    <div className="msg-top">
                      <div className="msg-sender">
                        <span>{sMeta.flag}</span>
                        <span>{msg.sender}</span>
                        <span style={{ fontSize: 11, fontWeight: "normal", color: "var(--dip-muted)" }}>
                          ({sMeta.name})
                        </span>
                      </div>
                      <div className="msg-time">
                        {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </div>
                    </div>

                    <div
                      className="msg-text"
                      dir={RTL_LANGUAGE_CODES.has(msg.textLanguage) ? "rtl" : "auto"}
                      lang={msg.textLanguage}
                    >
                      {msg.text}
                    </div>

                    {msg.originalText && msg.originalText !== msg.text && (
                      <div className="msg-original">
                        Original: <bdi lang={msg.sourceLang}>{msg.originalText}</bdi>
                      </div>
                    )}

                    {msg.missing && <p className="dip-feed-date">Translation unavailable. Original statement shown.</p>}
                    {msg.corrected && <p className="dip-feed-date">Reviewed translation</p>}
                    {msg.comparison?.flagged && (
                      <p className="dip-status" role="status">
                        Check this translation.
                        {msg.comparison.missingNumbers.length > 0 && " Original only: " + msg.comparison.missingNumbers.join(", ") + "."}
                        {msg.comparison.addedNumbers.length > 0 && " Translation only: " + msg.comparison.addedNumbers.join(", ") + "."}
                        {msg.comparison.missingTerms?.length > 0 && " Check approved terms: " + msg.comparison.missingTerms.join(", ") + "."}
                        {Object.keys(msg.comparison.sourceModality || {}).length > 0 && " Wording may change the level of commitment."}
                      </p>
                    )}
                    <div className="msg-footer">
                      <button
                        className="btn-speak"
                        onClick={() => speakText(msg.text, msg.textLanguage, msg.id)}
                        title="Play translation"
                      >
                        {isSpeaking ? "🔊 Playing..." : "▶ Speak"}
                      </button>

                      {isHost && msg.saved && <button type="button" className="dip-text-link" onClick={() => setEditor(msg)}>Correct translation</button>}

                      {msg.risk?.risk_level && msg.risk.risk_level !== "low" && (
                        <span className="risk-badge high">⚠️ Flagged</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick diplomatic phrases */}
          <div className="room-controls">
            <div className="quick-chips">
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--dip-muted)", alignSelf: "center" }}>
                Quick Broadcast:
              </span>
              {SAMPLE_PHRASES.map((phrase, idx) => {
                const textForMe = phrase[myLanguageCode] || phrase.en;
                return (
                  <button
                    key={idx}
                    className="quick-chip"
                    onClick={() => handleSendMessage(textForMe)}
                  >
                    "{textForMe.slice(0, 36)}..."
                  </button>
                );
              })}
            </div>

            {/* Input & Mic row */}
            <div className="input-row">
              <button
                className={`btn-mic ${isListening ? "recording" : ""}`}
                onClick={toggleSpeechRecognition}
                disabled={!roomState.active || !roomState.options.external_processing}
                title={isListening ? "Stop listening" : `Speak in ${myMeta.name}`}
              >
                {isListening ? "⏹" : "🎙"}
              </button>

              <input
                type="text"
                className="room-input"
                aria-label="Statement to broadcast"
                maxLength={4500}
                dir="auto"
                placeholder={`Speak or type in ${myMeta.name}...`}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSendMessage();
                }}
              />

              <button className="btn-send" onClick={() => handleSendMessage()}>
                Broadcast ✈
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Share / QR Modal */}
      {showShareModal && (
        <div className="modal-overlay" onClick={() => setShowShareModal(false)}>
          <div className="share-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: 0, color: "var(--dip-ink)" }}>Join This Session</h3>
            <p style={{ color: "var(--dip-muted)", fontSize: 14 }}>
              Other participants can scan this QR code or enter the code to join.
            </p>

            {session?.qrCode && (
              <img src={session.qrCode} alt="QR Code" />
            )}

            <div style={{ margin: "14px 0", fontSize: 20, fontFamily: "monospace", fontWeight: "bold" }}>
              {session?.sessionCode}
            </div>

            <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
              <button
                className="btn-send"
                style={{ padding: "8px 18px" }}
                onClick={copySessionCode}
              >
                {copiedCode ? "✓ Copied Code" : "📋 Copy Code"}
              </button>
              <button
                className="btn-header"
                style={{ background: "var(--dip-ground)", color: "var(--dip-muted)" }}
                onClick={() => setShowShareModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

