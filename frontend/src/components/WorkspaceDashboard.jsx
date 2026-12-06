import { useState } from "react";
import { portalRequest } from "../services/portalApi";
import { saveDownload } from "../services/download";
import { RTL_LANGUAGE_CODES } from "../data/portalData";
import { portalLink } from "../services/portalRoutes";

function WorkspaceDashboard({
  t,
  listening,
  paused,
  pausePending,
  selectedInputLanguage,
  changeInputLanguage,
  inputLanguageNames,
  startListening,
  pauseListening,
  resumeListening,
  stopListening,
  languages,
  selectedLanguages,
  toggleLanguage,
  listeningLanguage,
  setListeningLanguage,
  languageCodes,
  speaking,
  speechError,
  stopSpeaking,
  liveTranscript,
  transcriptHistory,
  sourceLanguage,
  connected,
  visibleTranslations,
  languageFlags,
  languageCodesMap,
  speakTranslation,
  riskAnalysis,
  riskClass,
  riskLabel,
  sessionHistory,
  accessToken,
  historyNotice,
  guestMode,
}) {
  const [downloadNotice, setDownloadNotice] = useState("");
  const downloadPdf = async sessionId => {
    setDownloadNotice("");
    try {
      const pdf = await portalRequest("/api/sessions/" + sessionId + "/pdf", { token: accessToken, responseType: "blob" });
      saveDownload(pdf, "meeting-" + sessionId + ".pdf");
    } catch (error) {
      setDownloadNotice(error.status === 401 ? "This workspace has expired." : "This transcript could not be downloaded.");
    }
  };
  return (
    <div className="portal-width portal-main dip-live-dashboard">
      <section id="section-realtime" className="control-panel">
        <div className="control-column">
          <div className="control-heading">
            <div>
              <h3>{t.speaker}</h3>
            </div>
          </div>

          <select
            aria-label={t.speaker}
            value={selectedInputLanguage}
            onChange={event => changeInputLanguage(event.target.value)}
            className="gov-select"
          >
            {Object.entries(inputLanguageNames).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>

          <p className="helper-text">Select the language spoken by the speaker</p>
        </div>

        <div className="mic-zone">
          <button
            className={`big-mic ${listening && !paused ? "recording" : ""}`}
            onClick={listening ? stopListening : startListening}
            aria-label={listening ? "Stop listening" : "Start listening"}
            disabled={pausePending || (!connected && !listening)}
          >
            {listening ? t.stop : t.start}
          </button>

          <span>
            {pausePending
              ? "Finalizing current speech..."
              : paused
                ? "Microphone paused; transcript saved"
                : listening
                  ? "Speech auto-detected; analysis follows each utterance"
                  : "Start once to enable automatic speech detection"}
          </span>

          {listening && (
            <button
              className="pause-mic"
              onClick={paused ? resumeListening : pauseListening}
              disabled={pausePending}
            >
              {pausePending ? "Finalizing..." : paused ? "Resume" : "Pause"}
            </button>
          )}
        </div>

        <div className="control-column">
          <div className="control-heading">
            <div>
              <h3>
                {t.target}
                <small> (Select multiple)</small>
              </h3>
            </div>
          </div>

          <div className="language-select-box">
            {languages.map(language => (
              <button
                key={language}
                className={`language-chip ${
                  selectedLanguages.includes(language) ? "selected" : ""
                }`}
                onClick={() => toggleLanguage(language)}
                aria-pressed={selectedLanguages.includes(language)}
              >
                {language}

                {selectedLanguages.includes(language) && <b>×</b>}
              </button>
            ))}
          </div>

          <p className="helper-text">Choose one or more languages for translation</p>
        </div>
      </section>

      <section className="listen-panel">
        <div className="listen-heading">
          <div>
            <h3>{t.listening}</h3>

            <p>
              Choose the language you want to hear through the interpreter.
            </p>
          </div>
        </div>

        <select
          aria-label={t.listening}
          value={listeningLanguage}
          onChange={event => setListeningLanguage(event.target.value)}
          className="gov-select listening-select"
        >
          {languages.map(language => (
            <option key={language} value={languageCodes[language]}>
              {language}
            </option>
          ))}
        </select>

        <div className="speech-status">
          <span className={speaking ? "speaking-dot active" : "speaking-dot"} />

          <span role="status">{speechError || (speaking ? "Speaking" : "Not speaking")}</span>

          {speaking && (
            <button className="stop-speech" onClick={stopSpeaking}>
              Stop Speech
            </button>
          )}
        </div>
      </section>

      <section className="dashboard-grid">
        <div className="government-card transcript-card">
          <div className="card-title-row">
            <div>
              <h3>{t.transcript}</h3>
            </div>

            {listening && !paused && !pausePending && (
              <span className="live-label">
                <i />
                LIVE
              </span>
            )}
          </div>

          <div
            className={`transcript-box ${
              !liveTranscript && transcriptHistory.length === 0 ? "empty" : ""
            }`}
          >
            {transcriptHistory.map((sentence, index) => (
              <p key={`${sentence}-${index}`} dir="auto">{sentence}</p>
            ))}

            {liveTranscript && <p className="live-transcript" dir="auto">{liveTranscript}</p>}

            {!liveTranscript && transcriptHistory.length === 0 && (
              <p>{paused ? "Paused. No speech was detected." : listening ? "Listening..." : "Start listening to transcribe speech."}</p>
            )}
          </div>
        </div>

        <div className="government-card">
          <div className="card-title-row">
            <div>
              <h3>{t.source}</h3>
            </div>
          </div>

          <div className="detected-box">
            <strong>{sourceLanguage.name}</strong>
            <span>{sourceLanguage.code.toUpperCase()}</span>
          </div>
        </div>

        <div className="government-card">
          <div className="card-title-row">
            <div>
              <h3>{t.connection}</h3>
            </div>
          </div>

          <div className="connection-large">
            <span className={connected ? "connected-dot" : "disconnected-dot"} />

            <strong>{connected ? t.connected : t.disconnected}</strong>
          </div>

        </div>
      </section>

      <section id="section-diplomatic" className="government-card translations-panel">
        <div className="section-title">
          <div>
            <h3>{t.translations}</h3>
            <p>Simultaneous multilingual interpretation output</p>
          </div>
        </div>

        {visibleTranslations.length === 0 ? (
          <div className="empty-selection">Select at least one target language.</div>
        ) : (
          <div className="translation-grid">
            {visibleTranslations.map(item => {
              const code = languageCodesMap[item.language];

              return (
                <article className="translation-card" key={item.language}>
                  <div className="translation-heading">
                    <strong>
                      {languageFlags[item.language]} {item.language}
                    </strong>

                    <button
                      className="speaker-button"
                      disabled={!item.text}
                      onClick={() => speakTranslation(item.text, code)}
                      aria-label={`Speak ${item.language} translation`}
                    >
                      Play
                    </button>
                  </div>

                  <div
                    className="translation-content"
                    lang={item.text ? code : "en"}
                    dir={item.text && RTL_LANGUAGE_CODES.has(code) ? "rtl" : "ltr"}
                  >
                    {item.text || "Translation will appear here..."}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="government-card session-history-panel">
        {(historyNotice || downloadNotice) && <p className="dip-status" role="status">{downloadNotice || historyNotice}</p>}
        <div className="section-title">
          <div>
            <h3>Session History</h3>
            <p>{guestMode ? "Recent sessions in this guest workspace" : "Recent saved interpretation sessions for your account"}</p>
          </div>
        </div>

        {sessionHistory.length === 0 ? (
          <div className="empty-selection">
            No saved sessions yet. Start a live interpretation session to create one.
          </div>
        ) : (
          <div className="session-history-list">
            {sessionHistory.map(session => (
              <article key={session.id} className="session-history-item">
                <div className="session-history-top">
                  <strong>Session #{session.id}</strong>
                  <span>{new Date(session.createdAt).toLocaleString()}</span>
                </div>

                <div className="session-history-meta">
                  <span>{session.sourceLanguage.toUpperCase()}</span>
                  <span>{session.targetLanguages.join(", ") || "No targets selected"}</span>
                  <span>{session.segments?.length || 0} saved segments</span>
                </div>

                {session.segments?.length > 0 && (
                  <details className="session-transcript-details">
                    <summary>View saved transcript</summary>
                    <div>
                      {session.segments.map(segment => (
                        <p key={segment.id} dir="auto">{segment.transcript}</p>
                      ))}
                    </div>
                  </details>
                )}

                {session.pdfAvailable && (
                  <button
                    type="button"
                    className="session-pdf-download"
                    onClick={() => downloadPdf(session.id)}
                  >
                    Download PDF
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {riskAnalysis && <section id="section-risk" className="risk-panel">
        <div className="risk-header">
          <div className="risk-title">
            <div>
              <h3>{t.riskTitle}</h3>
              <p>Rule-based assessment of the last finalized statement.</p>
            </div>
          </div>

          <span className={`risk-main-badge ${riskClass}`}>
            <i />
            {riskLabel}
          </span>
        </div>

        <div className="risk-overview">
          <div>
            <span>Risk Score</span>
            <strong>{riskAnalysis.risk_score || 0}</strong>
          </div>

          <div>
            <span>Ambiguity</span>
            <strong>{riskAnalysis.ambiguity ? "Flagged" : "No finding"}</strong>
          </div>

          <div>
            <span>Uncertainty</span>
            <strong>{riskAnalysis.uncertainty ? "Flagged" : "No finding"}</strong>
          </div>

          <div>
            <span>Attribution Risk</span>
            <strong>{riskAnalysis.attribution_risk ? "Flagged" : "No finding"}</strong>
          </div>

          <div>
            <span>Escalatory Language</span>
            <strong>{riskAnalysis.escalatory_language ? "Flagged" : "No finding"}</strong>
          </div>
        </div>
        <a className="dip-text-link" href={portalLink("analysis")}>Open statement analysis</a>
      </section>}
    </div>
  );
}

export default WorkspaceDashboard;
