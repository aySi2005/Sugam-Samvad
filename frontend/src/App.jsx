import { useEffect, useRef, useState } from "react";
import LoginPage from "./components/LoginPage";
import PortalWorkspace from "./components/PortalWorkspace.jsx";
import SessionHome from "./components/SessionHome";
import MultiDeviceRoom from "./components/MultiDeviceRoom";
import WorkspaceDashboard from "./components/WorkspaceDashboard";
import AmbiguityDashboard from "./components/AmbiguityDashboard";
import { AboutPortal, AnnouncementDetails, DiplomaticHome, DiplomaticUpdates } from "./components/DiplomaticPages";
import { portalLink, readPortalRoute } from "./services/portalRoutes";
import {
  INPUT_LANGUAGE_NAMES as inputLanguageNames,
  LANGUAGES as languages,
  LANGUAGE_CODES as languageCodes,
  LANGUAGE_FLAGS as languageFlags,
  PORTAL_TEXT as portalText,
} from "./data/portalData";
import { useSpeechSynthesis } from "./hooks/useSpeechSynthesis";
import { useGuestWorkspace } from "./hooks/useGuestWorkspace";
import { createWebSocket } from "./services/websocket";
import "./App.css";
import { portalRequest } from "./services/portalApi";
import DeviceCheck from "./components/DeviceCheck";
import PageHero from "./components/PageHero";
import WorkspaceStatus from "./components/WorkspaceStatus";



function App() {
  const [loggedUser, setLoggedUser] = useState(() => {
    try {
      const savedUser = JSON.parse(localStorage.getItem("sugamSamvadUser"));
      return typeof savedUser?.accessToken === "string" && savedUser.accessToken ? savedUser : null;
    } catch {
      return null;
    }
  });
  const [listening, setListening] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pausePending, setPausePending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [liveNotice, setLiveNotice] = useState("");
  const [historyNotice, setHistoryNotice] = useState("");

  const [route, setRoute] = useState(readPortalRoute);
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [activeSession, setActiveSession] = useState(null);
  const [darkMode, setDarkMode] = useState(false);
  const [fontScale, setFontScale] = useState(1);
  const [portalLanguage, setPortalLanguage] = useState("en");
  const [showSettings, setShowSettings] = useState(false);
  const [expiredToken, setExpiredToken] = useState(null);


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

  const [riskAnalysis, setRiskAnalysis] = useState(null);

  const [selectedLanguages, setSelectedLanguages] = useState(languages);

  const socketRef = useRef(null);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const micRequestRef = useRef(null);
  const sourceRef = useRef(null);
  const workletRef = useRef(null);
  const historyRefreshRef = useRef(null);
  const speechActiveRef = useRef(false);
  const silenceTimerRef = useRef(null);
  const pausedRef = useRef(false);
  const recordingControlRef = useRef(null);
  const listeningLanguageRef = useRef("en");
  const { speaking, speechError, speakTranslation, stopSpeaking } = useSpeechSynthesis();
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
    const navigate = () => {
      setRoute(readPortalRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  const interpretationVisible = route.section === "live";
  const needsWorkspace = interpretationVisible || route.section === "analysis" || route.section === "sessions";
  const guest = useGuestWorkspace(needsWorkspace && !loggedUser);
  const workspace = loggedUser || guest.workspace;
  const accessToken = workspace?.accessToken;
  const workspaceExpired = Boolean(accessToken && expiredToken === accessToken);
  const workspaceReady = Boolean(accessToken && !workspaceExpired);
  const shouldConnect = workspaceReady && (interpretationVisible || listening || pausePending);

  const releaseAudio = async () => {
    micRequestRef.current = null;
    window.clearTimeout(silenceTimerRef.current);
    silenceTimerRef.current = null;
    speechActiveRef.current = false;

    const worklet = workletRef.current;
    const source = sourceRef.current;
    const context = audioContextRef.current;
    const stream = streamRef.current;
    workletRef.current = null;
    sourceRef.current = null;
    audioContextRef.current = null;
    streamRef.current = null;
    if (worklet) worklet.port.onmessage = null;
    stream?.getTracks().forEach(track => track.stop());
    try {
      worklet?.disconnect();
      source?.disconnect();
    } catch {
      // Closing the context also releases its disconnected nodes.
    }
    if (context && context.state !== "closed") await context.close().catch(() => {});
    setListening(false);
    setPaused(false);
    setPausePending(false);
    pausedRef.current = false;
  };

  useEffect(() => {
    if (!shouldConnect) return;
    let isMounted = true;
    let reconnectTimer = null;
    let socket = null;

    const connectSocket = () => {
      if (!isMounted) {
        return;
      }

      setConnected(false);

      socket = createWebSocket({
        credential: accessToken,
        onOpen: () => {
          if (!isMounted) {
            return;
          }

          setConnected(true);
          setLiveNotice("");
        },

        onMessage: event => {
          if (!isMounted) return;
          try {
            const data = JSON.parse(event.data);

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

            if (data.type === "language_detected") {
              setSourceLanguage({
                code: data.code,
                name: data.language,
              });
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
                setAnalysisRevision(previous => previous + 1);
                const code = listeningLanguageRef.current;
                const spokenText = data.translations?.[inputLanguageNames[code]];

                if (spokenText) {
                  speakTranslation(spokenText, code);
                }
              }
            }

            if (data.type === "risk_analysis") {
              setRiskAnalysis(data.data || null);
              setAnalysisRevision(previous => previous + 1);
            }

            if (data.type === "error") {
              setLiveNotice("Interpretation is temporarily unavailable. Try again shortly.");
            }

          } catch (error) {
            console.error(
              "❌ Message error:",
              error
            );
          }
        },

        onError: () => {
          if (isMounted) {
            setConnected(false);
          }
        },

        onClose: event => {
          if (!isMounted) {
            return;
          }

          setConnected(false);

          const pendingControl = recordingControlRef.current;
          if (pendingControl) {
            window.clearTimeout(pendingControl.timeoutId);
            recordingControlRef.current = null;
            pendingControl.resolve(false);
          }

          if (event.code === 1008) {
            setExpiredToken(accessToken);
            stopSpeaking();
            void releaseAudio();
            return;
          }
          reconnectTimer = window.setTimeout(connectSocket, 2000);
        },
      });

      socketRef.current = socket;
    };

    reconnectTimer = window.setTimeout(connectSocket, 0);

    return () => {
      isMounted = false;

      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
      }

      if (socketRef.current === socket) socketRef.current = null;
      if (socket?.readyState === WebSocket.OPEN) socket.close();
      if (socket?.readyState === WebSocket.CONNECTING) socket.onopen = () => socket.close();
    };
  // Mutable refs provide runtime state while the signed-in user stays the same.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldConnect, accessToken]);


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
    if (!connected || listening || micRequestRef.current) return;
    const micRequest = {};
    micRequestRef.current = micRequest;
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
        source_language: selectedInputLanguage,
        target_languages: selectedLanguages,
      });

      setTranscriptHistory([]);
      setLiveTranscript("");
      setTranslations({});

      setRiskAnalysis(null);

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

      if (micRequestRef.current !== micRequest) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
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
      if (micRequestRef.current !== micRequest) return;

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
      if (micRequestRef.current !== micRequest) return;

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

    } catch {
      if (micRequestRef.current === micRequest) {
        setLiveNotice("The microphone could not start. Check your browser permission and microphone.");
        void stopListening();
      }
    } finally {
      if (micRequestRef.current === micRequest) micRequestRef.current = null;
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

    await releaseAudio();
    void refreshSessionHistory();
  };

  const refreshSessionHistory = async () => {
    if (!accessToken) return;
    historyRefreshRef.current?.abort();
    const controller = new AbortController();
    historyRefreshRef.current = controller;
    try {
      const data = await portalRequest("/api/sessions", { token: accessToken, signal: controller.signal });
      if (controller.signal.aborted) return;
      setSessionHistory(data.sessions || []);
      setHistoryNotice("");
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.status === 401) setExpiredToken(accessToken);
        else setHistoryNotice("Saved sessions are temporarily unavailable.");
      }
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


  const increaseFont = () => {
    setFontScale(current => Math.min(current + 0.1, 1.5));
  };

  const decreaseFont = () => {
    setFontScale(current => Math.max(current - 0.1, 0.8));
  };

  const resetFont = () => {
    setFontScale(1);
  };

  const handlePortalLanguage = language => {
    setPortalLanguage(language);
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  };

  useEffect(() => {
    if (loggedUser) {
      localStorage.setItem("sugamSamvadUser", JSON.stringify(loggedUser));
    } else {
      localStorage.removeItem("sugamSamvadUser");
    }
  }, [loggedUser]);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    portalRequest("/api/sessions", { token: accessToken, signal: controller.signal }).then(data => {
      setSessionHistory(data.sessions || []);
      setHistoryNotice("");
    }).catch(error => {
      if (!controller.signal.aborted) {
        if (error.status === 401) setExpiredToken(accessToken);
        else setHistoryNotice("Saved sessions are temporarily unavailable.");
      }
    });
    return () => controller.abort();
  }, [accessToken]);

  const clearWorkspace = async () => {
    if (listening) await stopListening();
    else await releaseAudio();
    stopSpeaking();
    historyRefreshRef.current?.abort();
    historyRefreshRef.current = null;
    setConnected(false);
    setLiveTranscript("");
    setTranscriptHistory([]);
    setTranslations({});
    setRiskAnalysis(null);
    setSessionHistory([]);
    setHistoryNotice("");
    setLiveNotice("");
    setActiveSession(null);
    setExpiredToken(null);
  };

  const signOut = async () => {
    await clearWorkspace();
    if (loggedUser?.accessToken) {
      void portalRequest("/api/auth/session", { method: "DELETE", token: loggedUser.accessToken }).catch(() => {});
    }
    setLoggedUser(null);
    window.location.hash = portalLink("home");
  };

  const restartWorkspace = async () => {
    await clearWorkspace();
    setLoggedUser(null);
    if (!loggedUser) guest.restart();
  };

  const visibleTranslations = languages
    .filter(language => selectedLanguages.includes(language))
    .map(language => ({ language, text: translations[language] || "" }));
  const riskLevel = riskAnalysis?.risk_level || "low";

  const workspaceStatus = <WorkspaceStatus failed={guest.failed} expired={workspaceExpired} retry={restartWorkspace} />;
  const interpretationTitle = portalLanguage === "en" ? "Live Interpretation" : t.realtime;
  const interpretation = interpretationVisible && (
    <section className="dip-live-workspace" aria-labelledby="live-interpretation-heading">
      <PageHero title={interpretationTitle} headingId="live-interpretation-heading">
        <p>Transcribe speech in real time and listen to translations in your chosen languages.</p>
      </PageHero>
      <div className="dip-wrap dip-live-head">
        <div className="dip-live-preflight">
          <p className="dip-feed-date">Audio goes to the interpretation server. Translation may use online providers. {loggedUser ? "Finalized transcripts are saved to your account." : "Guest work is available in this tab for up to 24 hours."}</p>
          {!listening && <DeviceCheck key={listeningLanguage} languageCode={listeningLanguage} />}
        </div>
        {!workspaceReady && workspaceStatus}
        {liveNotice && <p className="dip-status" role="status">{liveNotice}</p>}
        {workspaceReady && !connected && !liveNotice && <p className="dip-status" role="status">Connecting to the interpretation service…</p>}
      </div>
      {workspaceReady && (
        <WorkspaceDashboard
          t={t}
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
          speechError={speechError}
          stopSpeaking={stopSpeaking}
          liveTranscript={liveTranscript}
          transcriptHistory={transcriptHistory}
          sourceLanguage={sourceLanguage}
          connected={connected}
          visibleTranslations={visibleTranslations}
          languageFlags={languageFlags}
          languageCodesMap={languageCodes}
          speakTranslation={speakTranslation}
          riskAnalysis={riskAnalysis}
          riskClass={"risk-" + riskLevel}
          riskLabel={riskLevel.replace("-", " ")}
          sessionHistory={sessionHistory}
          accessToken={accessToken}
          historyNotice={historyNotice}
          guestMode={!loggedUser}
        />
      )}
    </section>
  );

  let page;
  switch (route.section) {
    case "updates":
      page = <DiplomaticUpdates params={route.params} />;
      break;
    case "announcement":
      page = <AnnouncementDetails id={route.id} />;
      break;
    case "about":
      page = <AboutPortal />;
      break;
    case "analysis":
      page = <AmbiguityDashboard token={workspaceReady ? accessToken : undefined} revision={analysisRevision} workspaceStatus={workspaceStatus} restartWorkspace={restartWorkspace} />;
      break;
    case "signin": {
      const requested = route.params.get("next");
      const next = ["home", "analysis", "sessions", "updates", "about"].includes(requested) ? requested : "live";
      page = <LoginPage next={next} onLoginSuccess={async user => {
        await clearWorkspace();
        setLoggedUser(user);
        window.location.hash = portalLink(next);
      }} />;
      break;
    }
    case "sessions":
      page = activeSession ? (
        <MultiDeviceRoom
          session={activeSession.session}
          participant={activeSession.participant}
          participantToken={activeSession.participantToken}
          account={workspaceReady ? workspace : null}
          onLeave={() => setActiveSession(null)}
        />
      ) : (
        <SessionHome onSessionStarted={setActiveSession} workspace={workspaceReady ? workspace : null} workspaceStatus={workspaceStatus} />
      );
      break;
    case "live":
      page = interpretation;
      break;
    default:
      page = <DiplomaticHome />;
  }

  return (
    <PortalWorkspace
      route={route.section}
      updateQuery={route.section === "updates" ? route.params.get("query") || "" : ""}
      loggedUser={loggedUser}
      listening={listening && !paused}
      signOut={signOut}
      darkMode={darkMode}
      setDarkMode={setDarkMode}
      fontScale={fontScale}
      decreaseFont={decreaseFont}
      resetFont={resetFont}
      increaseFont={increaseFont}
      t={t}
      showSettings={showSettings}
      setShowSettings={setShowSettings}
      portalLanguage={portalLanguage}
      handlePortalLanguage={handlePortalLanguage}
      languages={languages}
      selectedLanguages={selectedLanguages}
      toggleLanguage={toggleLanguage}
    >
      {page}
    </PortalWorkspace>
  );
}

export default App;
