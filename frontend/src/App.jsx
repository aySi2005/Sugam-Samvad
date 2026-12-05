import { useEffect, useRef, useState } from "react";
import ConnectionLoader from "./components/ConnectionLoader";
import LoginPage from "./components/LoginPage";
import PortalWorkspace from "./components/PortalWorkspace.jsx";
import SessionHome from "./components/SessionHome";
import MultiDeviceRoom from "./components/MultiDeviceRoom";
import {
  INPUT_LANGUAGE_NAMES as inputLanguageNames,
  LANGUAGES as languages,
  LANGUAGE_CODES as languageCodes,
  LANGUAGE_FLAGS as languageFlags,
  PORTAL_TEXT as portalText,
} from "./data/portalData";
import { useSpeechSynthesis } from "./hooks/useSpeechSynthesis";
import { createWebSocket } from "./services/websocket";
import "./App.css";
import { API_BASE } from "./config";



function App() {
  const [loggedUser, setLoggedUser] = useState(() => {
    const savedUser = localStorage.getItem("sugamSamvadUser");
    return savedUser ? JSON.parse(savedUser) : null;
  });
  const [listening, setListening] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pausePending, setPausePending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [backendStatus, setBackendStatus] = useState("connecting");

  const [activeSection, setActiveSection] = useState("home");
  const [activeSession, setActiveSession] = useState(null);
  const [guestSessionMode, setGuestSessionMode] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [fontScale, setFontScale] = useState(1);
  const [portalLanguage, setPortalLanguage] = useState("en");
  const [showSettings, setShowSettings] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [scrolled, setScrolled] = useState(false);

  const [transcriptHistory, setTranscriptHistory] = useState([]);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [sessionHistory, setSessionHistory] = useState([]);

  const [sourceLanguage, setSourceLanguage] = useState({
    code: "en",
    name: "English",
  });

  const [selectedInputLanguage, setSelectedInputLanguage] =
    useState("en");

  const [listeningLanguage, setListeningLanguage] =
  useState("en");

  const [translations, setTranslations] = useState({});

  const [riskAnalysis, setRiskAnalysis] = useState({
    risk_level: "low",
    risk_score: 0,
    risk_terms: [],
    risk_categories: [],
    ambiguity: false,
    ambiguity_score: 0,
    ambiguous_terms: [],
    ambiguity_categories: [],
    uncertainty: false,
    uncertainty_terms: [],
    attribution_risk: false,
    attribution_terms: [],
    escalatory_language: false,
    escalatory_terms: [],
  });

  const [selectedLanguages, setSelectedLanguages] = useState([
    "English",
    "Hindi",
    "French",
    "Arabic",
    "Spanish",
    "Russian",
    "Italian",
    "Japanese",
    "German",
    "Hebrew",
  ]);

  const socketRef = useRef(null);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const sourceRef = useRef(null);
  const workletRef = useRef(null);
  const speechActiveRef = useRef(false);
  const silenceTimerRef = useRef(null);
  const pausedRef = useRef(false);
  const recordingControlRef = useRef(null);
  const listeningLanguageRef = useRef("en");
  const { speaking, speakTranslation, stopSpeaking } = useSpeechSynthesis();
  const SPEECH_THRESHOLD = 0.008;
  const SILENCE_TIMEOUT = 900;

  const settleRecordingControl = responseType => {
    const pendingControl = recordingControlRef.current;
    if (!pendingControl || pendingControl.responseType !== responseType) {
      return;
    }

    window.clearTimeout(pendingControl.timeoutId);
    recordingControlRef.current = null;
    pendingControl.resolve(true);
  };

  const t = portalText[portalLanguage];


  useEffect(() => {
    listeningLanguageRef.current =
      listeningLanguage;
  }, [listeningLanguage]);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 180);
    };

    window.addEventListener("scroll", handleScroll);

    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);


  useEffect(() => {
    let isMounted = true;
    let reconnectTimer = null;
    let socket = null;

    const connectSocket = () => {
      if (!isMounted) {
        return;
      }

      setConnected(false);
      setBackendStatus("connecting");

      socket = createWebSocket({
        onOpen: () => {
          if (!isMounted) {
            return;
          }

          console.log("✅ Connected to backend");
          setConnected(true);
          setBackendStatus("connected");
        },

        onMessage: event => {
          try {
            const data = JSON.parse(event.data);

            console.log("📩 Backend:", data);

            if (data.type === "connection") {
              console.log(data.message);
            }

            if (data.type === "recording_paused") {
              setPaused(true);
              setPausePending(false);
              setLiveTranscript("");
              settleRecordingControl(data.type);
            }

            if (data.type === "recording_resumed") {
              setPaused(false);
              setPausePending(false);
              settleRecordingControl(data.type);
            }

            if (data.type === "recording_stopped") {
              setPaused(false);
              setPausePending(false);
              setListening(false);
              setLiveTranscript("");
              settleRecordingControl(data.type);
            }

            if (data.type === "partial_transcript") {
              setLiveTranscript(data.text || "");
            }

            if (
              data.type === "final_transcript" &&
              data.text
            ) {
              setTranscriptHistory(previous => {
                const lastSentence =
                  previous[previous.length - 1];

                if (lastSentence === data.text) {
                  return previous;
                }

                return [
                  ...previous,
                  data.text,
                ];
              });

              setLiveTranscript("");
            }

            if (
              data.type === "translations" ||
              data.type === "partial_translations"
            ) {
              setTranslations(previous => ({
                ...previous,
                ...(data.translations || {}),
              }));

              if (data.type === "translations") {
                const languageMap = {
                  en: "English",
                  hi: "Hindi",
                  fr: "French",
                  ar: "Arabic",
                  es: "Spanish",
                };

                const targetLanguage =
                  languageMap[
                    listeningLanguageRef.current
                  ];

                const spokenText =
                  data.translations?.[targetLanguage];

                if (spokenText) {
                  speakTranslation(
                    spokenText,
                    listeningLanguageRef.current
                  );
                }
              }
            }

            if (data.type === "risk_analysis") {
              setRiskAnalysis(
                data.data || {}
              );
            }

            if (data.type === "error") {
              console.error(
                "❌ Backend:",
                data.message
              );
            }

          } catch (error) {
            console.error(
              "❌ Message error:",
              error
            );
          }
        },

        onError: error => {
          console.error(
            "❌ WebSocket error:",
            error
          );

          if (isMounted) {
            setConnected(false);
            setBackendStatus("connecting");
          }
        },

        onClose: () => {
          if (!isMounted) {
            return;
          }

          console.log(
            "🔴 WebSocket closed"
          );

          setConnected(false);
          setBackendStatus("connecting");

          const pendingControl = recordingControlRef.current;
          if (pendingControl) {
            window.clearTimeout(pendingControl.timeoutId);
            recordingControlRef.current = null;
            pendingControl.resolve(false);
          }

          reconnectTimer = window.setTimeout(() => {
            connectSocket();
          }, 2000);
        },
      });

      socketRef.current = socket;
    };

    connectSocket();

    return () => {
      isMounted = false;

      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
      }

      if (socketRef.current) {
        try {
          socketRef.current.close();
        } catch (error) {
          void error;
        }
      }
    };
  // The socket is intentionally created once; mutable refs provide current runtime state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const sendJSON = data => {
    const socket = socketRef.current;

    if (
      socket &&
      socket.readyState === WebSocket.OPEN
    ) {
      socket.send(
        JSON.stringify(data)
      );
    }
  };

  const requestRecordingControl = (type, responseType) => {
    const socket = socketRef.current;
    if (
      !socket ||
      socket.readyState !== WebSocket.OPEN ||
      recordingControlRef.current
    ) {
      return Promise.resolve(false);
    }

    return new Promise(resolve => {
      const timeoutId = window.setTimeout(() => {
        recordingControlRef.current = null;
        resolve(false);
      }, 30000);

      recordingControlRef.current = {
        responseType,
        resolve,
        timeoutId,
      };

      socket.send(JSON.stringify({ type }));
    });
  };


  const handleAudio = event => {
    const data = event.data;

    if (
      !data ||
      data.type !== "audio"
    ) {
      return;
    }

    if (pausedRef.current) {
      return;
    }

    const socket = socketRef.current;

    if (
      socket &&
      socket.readyState === WebSocket.OPEN
    ) {
      socket.send(data.pcm);
    }

    const rms = data.rms;

    if (rms > SPEECH_THRESHOLD) {
      if (!speechActiveRef.current) {
        speechActiveRef.current = true;

        sendJSON({
          type: "SPEECH_START",
        });
      }

      if (silenceTimerRef.current) {
        clearTimeout(
          silenceTimerRef.current
        );

        silenceTimerRef.current = null;
      }

      return;
    }

    if (
      speechActiveRef.current &&
      !silenceTimerRef.current
    ) {
      silenceTimerRef.current =
        setTimeout(() => {
          speechActiveRef.current = false;

          sendJSON({
            type: "SPEECH_END",
          });

          silenceTimerRef.current = null;
        }, SILENCE_TIMEOUT);
    }
  };


  const startListening = async () => {
    try {
      stopSpeaking();

      pausedRef.current = false;
      setPaused(false);
      setPausePending(false);

      if (
        !socketRef.current ||
        socketRef.current.readyState !==
          WebSocket.OPEN
      ) {
        return;
      }

      sendJSON({
        type: "SESSION_START",
        user_id: loggedUser?.id,
        source_language: selectedInputLanguage,
        target_languages: selectedLanguages,
      });

      setTranscriptHistory([]);
      setLiveTranscript("");
      setTranslations({});

      setRiskAnalysis({
        risk_level: "low",
        risk_score: 0,
        risk_terms: [],
        risk_categories: [],
        ambiguity: false,
        ambiguity_score: 0,
        ambiguous_terms: [],
        ambiguity_categories: [],
        uncertainty: false,
        uncertainty_terms: [],
        attribution_risk: false,
        attribution_terms: [],
        escalatory_language: false,
        escalatory_terms: [],
      });

      setSourceLanguage({
        code: selectedInputLanguage,
        name:
          inputLanguageNames[
            selectedInputLanguage
          ],
      });

      const stream =
        await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

      streamRef.current = stream;

      const AudioContext =
        window.AudioContext ||
        window.webkitAudioContext;

      const audioContext =
        new AudioContext({
          sampleRate: 16000,
        });

      audioContextRef.current =
        audioContext;

      if (
        audioContext.state ===
        "suspended"
      ) {
        await audioContext.resume();
      }

      console.log(
        "🔊 Sample rate:",
        audioContext.sampleRate
      );

      sendJSON({
        type: "AUDIO_CONFIG",
        sample_rate:
          audioContext.sampleRate,
      });

      sendJSON({
        type: "SOURCE_LANGUAGE",
        language:
          selectedInputLanguage,
      });

      await audioContext.audioWorklet.addModule(
        "/pcm-processor.js"
      );

      const source =
        audioContext.createMediaStreamSource(
          stream
        );

      sourceRef.current = source;

      const worklet =
        new AudioWorkletNode(
          audioContext,
          "pcm-processor"
        );

      workletRef.current = worklet;

      worklet.port.onmessage =
        handleAudio;

      const silentGain =
        audioContext.createGain();

      silentGain.gain.value = 0;

      source.connect(worklet);

      worklet.connect(
        silentGain
      );

      silentGain.connect(
        audioContext.destination
      );

      setListening(true);

      console.log(
        "🟢 MICROPHONE LISTENING"
      );

    } catch (error) {
      console.error(
        "❌ Microphone error:",
        error
      );

      alert(
        "Could not access microphone. Please allow microphone permission."
      );

      stopListening();
    }
  };

  const pauseListening = async () => {
    if (!listening || pausedRef.current || pausePending) {
      return;
    }

    pausedRef.current = true;
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    speechActiveRef.current = false;
    setPausePending(true);
    streamRef.current?.getAudioTracks().forEach(track => {
      track.enabled = false;
    });

    const acknowledged = await requestRecordingControl(
      "PAUSE_RECORDING",
      "recording_paused",
    );

    if (!acknowledged) {
      pausedRef.current = false;
      streamRef.current?.getAudioTracks().forEach(track => {
        track.enabled = true;
      });
      setPausePending(false);
      return;
    }

    void refreshSessionHistory();
  };

  const resumeListening = async () => {
    if (!listening || !paused || pausePending) {
      return;
    }

    setPausePending(true);
    const acknowledged = await requestRecordingControl(
      "RESUME_RECORDING",
      "recording_resumed",
    );

    if (!acknowledged) {
      setPausePending(false);
      return;
    }

    pausedRef.current = false;
    streamRef.current?.getAudioTracks().forEach(track => {
      track.enabled = true;
    });
  };


  const stopListening = async () => {
    stopSpeaking();

    pausedRef.current = true;
    streamRef.current?.getAudioTracks().forEach(track => {
      track.enabled = false;
    });

    if (listening) {
      setPausePending(true);
      await requestRecordingControl("STOP_RECORDING", "recording_stopped");
    }

    if (
      silenceTimerRef.current
    ) {
      clearTimeout(
        silenceTimerRef.current
      );

      silenceTimerRef.current = null;
    }

    speechActiveRef.current =
      false;

    if (workletRef.current) {
      try {
        workletRef.current.port.onmessage =
          null;

        workletRef.current.disconnect();
      } catch (error) {
        void error;
      }

      workletRef.current = null;
    }

    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch (error) {
        void error;
      }

      sourceRef.current = null;
    }

    if (audioContextRef.current) {
      try {
        await audioContextRef.current.close();
      } catch (error) {
        void error;
      }

      audioContextRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current
        .getTracks()
        .forEach(track =>
          track.stop()
        );

      streamRef.current = null;
    }

    setListening(false);
    setPaused(false);
    setPausePending(false);
    pausedRef.current = false;
    void refreshSessionHistory();
  };

  const refreshSessionHistory = async () => {
    if (!loggedUser?.id) {
      return;
    }

    try {
      const response = await fetch(`${API_BASE}/api/sessions?user_id=${loggedUser.id}`);
      if (response.ok) {
        const data = await response.json();
        setSessionHistory(data.sessions || []);
      }
    } catch (error) {
      console.error("Session history refresh failed", error);
    }
  };


  const changeInputLanguage =
    languageCode => {
      setSelectedInputLanguage(
        languageCode
      );

      setSourceLanguage({
        code: languageCode,
        name:
          inputLanguageNames[
            languageCode
          ],
      });

      sendJSON({
        type: "SOURCE_LANGUAGE",
        language: languageCode,
      });
    };


  const toggleLanguage =
    language => {
      setSelectedLanguages(
        current => {
          if (
            current.includes(language)
          ) {
            return current.filter(
              item =>
                item !== language
            );
          }

          return [
            ...current,
            language,
          ];
        }
      );
    };


  const goToSection = section => {
    setActiveSection(section);

    if (section === "multi-device") {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (section === "settings") {
      setShowSettings(true);
      return;
    }

    if (section === "home") {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const element = document.getElementById(`section-${section}`);

    if (element) {
      element.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  };

  const increaseFont = () => {
    setFontScale(current => Math.min(current + 0.1, 1.5));
  };

  const decreaseFont = () => {
    setFontScale(current => Math.max(current - 0.1, 0.8));
  };

  const resetFont = () => {
    setFontScale(1);
  };

  const toggleTheme = () => {
    setDarkMode(current => !current);
  };

  const handlePortalLanguage = language => {
    setPortalLanguage(language);
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  };

  const handlePortalSearch = event => {
    event.preventDefault();

    const query = searchQuery.trim().toLowerCase();

    if (!query) {
      return;
    }

    const sectionMap = [
      ["risk", ["risk", "analysis", "जोखिम", "مخاطر"]],
      ["diplomatic", ["diplomatic", "assistance", "राजनयिक", "دبلوماسية"]],
      ["realtime", ["real-time", "interpretation", "translation", "व्याख्या", "الترجمة"]],
      ["settings", ["setting", "configuration", "सेटिंग", "إعدادات"]],
      ["home", ["home", "होम", "الرئيسية"]],
    ];

    const match = sectionMap.find(([, words]) =>
      words.some(word => query.includes(word))
    );

    if (match) {
      goToSection(match[0]);
    } else {
      const content = document.querySelector(".portal-main");
      const textContent = content?.innerText.toLowerCase() || "";

      if (textContent.includes(query)) {
        const firstMatch = Array.from(
          content.querySelectorAll("section, article, h1, h2, h3, p")
        ).find(node =>
          node.textContent.toLowerCase().includes(query)
        );

        firstMatch?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      } else {
        alert(`No portal section found for "${searchQuery}".`);
      }
    }
  };

  const showBackendLoader = backendStatus !== "connected";

  useEffect(() => {
    if (loggedUser) {
      localStorage.setItem("sugamSamvadUser", JSON.stringify(loggedUser));
    } else {
      localStorage.removeItem("sugamSamvadUser");
    }
  }, [loggedUser]);

  useEffect(() => {
    const loadSessionHistory = async () => {
      if (!loggedUser?.id) {
        setSessionHistory([]);
        return;
      }

      try {
        const response = await fetch(`${API_BASE}/api/sessions?user_id=${loggedUser.id}`);

        if (!response.ok) {
          throw new Error("Failed to load session history");
        }

        const data = await response.json();
        setSessionHistory(data.sessions || []);
      } catch (error) {
        console.error("Session history load failed", error);
      }
    };

    loadSessionHistory();
  }, [loggedUser?.id]);

  if (guestSessionMode) {
    if (activeSession) {
      return (
        <MultiDeviceRoom
          session={activeSession.session}
          participant={activeSession.participant}
          onLeave={() => {
            setActiveSession(null);
            setGuestSessionMode(false);
          }}
        />
      );
    }
    return (
      <SessionHome
        onSessionStarted={(data) => setActiveSession(data)}
        loggedUser={null}
        onBack={() => setGuestSessionMode(false)}
      />
    );
  }

  if (!loggedUser) {
    return (
      <LoginPage
        onLoginSuccess={setLoggedUser}
        onJoinSessionGuest={() => setGuestSessionMode(true)}
      />
    );
  }

  if (activeSession) {
    return (
      <div className={`sugam-shell ${darkMode ? "theme-dark" : "theme-light"}`} style={{ fontSize: `${fontScale}em` }}>
        <div className="logged-user-bar">
          <div className="logged-user-meta">
            <span className="logged-user-label">Signed in as</span>
            <strong>{loggedUser?.name || loggedUser?.email}</strong>
          </div>
          <button
            type="button"
            className="logged-user-signout"
            onClick={() => setActiveSession(null)}
          >
            ← Exit Session to Dashboard
          </button>
        </div>
        <MultiDeviceRoom
          session={activeSession.session}
          participant={activeSession.participant}
          onLeave={() => setActiveSession(null)}
        />
      </div>
    );
  }

  if (showBackendLoader) {
    return <ConnectionLoader backendStatus={backendStatus} />;
  }

  const visibleTranslations =
    languages
      .filter(language =>
        selectedLanguages.includes(
          language
        )
      )
      .map(language => ({
        language,
        text:
          translations[language] ||
          "",
        risk:
          language === "Arabic"
            ? "MEDIUM"
            : "LOW",
      }));

  const riskClass =
    riskAnalysis.risk_level === "high"
      ? "risk-high"
      : riskAnalysis.risk_level === "medium-high"
        ? "risk-medium-high"
        : riskAnalysis.risk_level === "medium"
          ? "risk-medium"
          : "risk-low";

  const riskLabel =
    (riskAnalysis.risk_level || "low")
      .replace("-", " ")
      .toUpperCase();

  return (
    <PortalWorkspace
      loggedUser={loggedUser}
      setLoggedUser={setLoggedUser}
      darkMode={darkMode}
      fontScale={fontScale}
      scrolled={scrolled}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      t={t}
      goToSection={goToSection}
      decreaseFont={decreaseFont}
      increaseFont={increaseFont}
      toggleTheme={toggleTheme}
      showSettings={showSettings}
      setShowSettings={setShowSettings}
      handlePortalLanguage={handlePortalLanguage}
      resetFont={resetFont}
      handlePortalSearch={handlePortalSearch}
      activeSection={activeSection}
      setActiveSection={setActiveSection}
      setActiveSession={setActiveSession}
      listening={listening}
      paused={paused}
      pausePending={pausePending}
      selectedInputLanguage={selectedInputLanguage}
      changeInputLanguage={changeInputLanguage}
      inputLanguageNames={inputLanguageNames}
      startListening={startListening}
      pauseListening={pauseListening}
      resumeListening={resumeListening}
      stopListening={stopListening}
      languages={languages}
      selectedLanguages={selectedLanguages}
      toggleLanguage={toggleLanguage}
      listeningLanguage={listeningLanguage}
      setListeningLanguage={setListeningLanguage}
      languageCodes={languageCodes}
      speaking={speaking}
      stopSpeaking={stopSpeaking}
      liveTranscript={liveTranscript}
      transcriptHistory={transcriptHistory}
      sourceLanguage={sourceLanguage}
      connected={connected}
      visibleTranslations={visibleTranslations}
      languageFlags={languageFlags}
      speakTranslation={speakTranslation}
      riskAnalysis={riskAnalysis}
      riskClass={riskClass}
      riskLabel={riskLabel}
      sessionHistory={sessionHistory}
      setDarkMode={setDarkMode}
      portalLanguage={portalLanguage}
    />
  );
}
export default App;