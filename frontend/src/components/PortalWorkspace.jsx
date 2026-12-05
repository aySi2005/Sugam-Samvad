import PortalHeader from "./PortalHeader";
import PortalNavigation from "./PortalNavigation";
import SessionHome from "./SessionHome";
import SettingsModal from "./SettingsModal";
import WorkspaceDashboard from "./WorkspaceDashboard";

function PortalWorkspace({
  loggedUser,
  setLoggedUser,
  darkMode,
  fontScale,
  scrolled,
  searchQuery,
  setSearchQuery,
  t,
  goToSection,
  decreaseFont,
  increaseFont,
  toggleTheme,
  showSettings,
  setShowSettings,
  handlePortalLanguage,
  resetFont,
  handlePortalSearch,
  activeSection,
  setActiveSection,
  setActiveSession,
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
  stopSpeaking,
  liveTranscript,
  transcriptHistory,
  sourceLanguage,
  connected,
  visibleTranslations,
  languageFlags,
  speakTranslation,
  riskAnalysis,
  riskClass,
  riskLabel,
  sessionHistory,
  setDarkMode,
  portalLanguage,
}) {
  return (
    <div
      className={`sugam-shell ${darkMode ? "theme-dark" : "theme-light"}`}
      style={{
        fontSize: `${fontScale}em`,
        "--portal-font-scale": fontScale,
      }}
    >
      <style>{`
        .theme-dark {
          background: #071827 !important;
          color: #e8f0f8 !important;
        }
        .theme-dark .hero-header,
        .theme-dark .portal-nav,
        .theme-dark .government-card,
        .theme-dark .control-panel,
        .theme-dark .listen-panel,
        .theme-dark .risk-panel,
        .theme-dark .portal-footer {
          background: #0d2235 !important;
          color: #e8f0f8 !important;
        }
        .theme-dark .portal-nav {
          border-color: #27445d !important;
        }
        .theme-dark h1,
        .theme-dark h2,
        .theme-dark h3,
        .theme-dark p,
        .theme-dark span,
        .theme-dark label {
          color: inherit;
        }
        .theme-dark .gov-select,
        .theme-dark .language-select-box,
        .theme-dark .transcript-box,
        .theme-dark .detected-box,
        .theme-dark .translation-content {
          background: #102b42 !important;
          color: #edf5fb !important;
          border-color: #38556d !important;
        }
        .theme-dark .scroll-header {
          background: #0b1e31 !important;
          color: #eef5fa !important;
          border-color: #2b4962 !important;
        }
        .theme-dark .scroll-search {
          background: #102b42 !important;
          border-color: #45627a !important;
        }
        .theme-dark .scroll-search select,
        .theme-dark .scroll-search input {
          background: #102b42 !important;
          color: #fff !important;
        }
        .theme-dark .settings-panel {
          background: #102b42 !important;
          color: #fff !important;
        }
        .settings-overlay {
          position: fixed;
          inset: 0;
          z-index: 10001;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          background: rgba(0,0,0,.52);
        }
        .settings-panel {
          width: min(560px, 100%);
          max-height: 90vh;
          overflow-y: auto;
          background: #fff;
          color: #102f56;
          border-radius: 16px;
          padding: 26px;
          box-shadow: 0 20px 60px rgba(0,0,0,.28);
        }
        .settings-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 1px solid #d9e6f3;
          padding-bottom: 14px;
          margin-bottom: 20px;
        }
        .settings-header h2 { margin: 0; }
        .settings-close {
          border: 0;
          background: transparent;
          font-size: 28px;
          cursor: pointer;
        }
        .settings-group {
          margin: 20px 0;
        }
        .settings-group h3 {
          margin: 0 0 10px;
        }
        .settings-row {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
        }
        .settings-row button,
        .settings-select {
          border: 1px solid #b8cbe0;
          background: #f4f8fc;
          color: #123b67;
          padding: 10px 16px;
          border-radius: 8px;
          cursor: pointer;
        }
        .settings-row button.selected {
          background: #1765b5;
          color: white;
          border-color: #1765b5;
        }
        .settings-select {
          width: 100%;
        }
        .portal-nav .nav-item {
          cursor: pointer;
        }
        .gov-tools button,
        .scroll-tools button {
          cursor: pointer;
          border: 0;
          background: transparent;
        }
        .india-gov-logo {
          width: 190px;
          height: 58px;
          max-width: 190px;
          max-height: 58px;
          object-fit: contain;
          object-position: left center;
          display: block;
        }
        .scroll-logo {
          width: 210px;
          min-width: 210px;
          height: 64px;
          display: flex;
          align-items: center;
          text-decoration: none;
          overflow: hidden;
        }
        .scroll-logo img {
          width: 190px !important;
          height: 58px !important;
          max-width: 190px !important;
          max-height: 58px !important;
          object-fit: contain !important;
        }
        .scroll-search {
          flex: 1;
        }
        .scroll-search-form {
          display: flex;
          width: 100%;
          align-items: center;
        }
        .scroll-search-input {
          flex: 1;
          min-width: 0;
          border: 0;
          outline: 0;
          background: transparent;
          padding: 12px;
          color: inherit;
          font: inherit;
        }
        .scroll-search-form select {
          border: 0;
          border-left: 1px solid #d5dce5;
          background: transparent;
          padding: 12px;
          color: inherit;
        }
        .scroll-search-form button {
          height: 100%;
        }
        @media (max-width: 1000px) {
          .scroll-tools {
            display: none !important;
          }
          .scroll-logo {
            min-width: 180px;
            width: 180px;
          }
          .india-gov-logo {
            width: 165px;
          }
        }
        @media (max-width: 700px) {
          .scroll-header {
            height: auto !important;
          }
          .scroll-header-inner {
            padding: 8px 0;
            gap: 10px !important;
          }
          .scroll-logo {
            min-width: 145px;
            width: 145px;
          }
          .scroll-logo img {
            width: 140px !important;
          }
          .scroll-search-form select {
            display: none;
          }
        }
      `}</style>

      <div className="logged-user-bar">
        <div className="logged-user-meta">
          <span className="logged-user-label">Signed in as</span>
          <strong>{loggedUser?.name || loggedUser?.email}</strong>
        </div>

        <button
          type="button"
          className="logged-user-signout"
          onClick={() => setLoggedUser(null)}
        >
          Sign out
        </button>
      </div>

      <PortalHeader
        scrolled={scrolled}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        t={t}
        goToSection={goToSection}
        decreaseFont={decreaseFont}
        increaseFont={increaseFont}
        toggleTheme={toggleTheme}
        setShowSettings={setShowSettings}
        handlePortalLanguage={handlePortalLanguage}
        darkMode={darkMode}
        resetFont={resetFont}
        handlePortalSearch={handlePortalSearch}
      />

      <PortalNavigation activeSection={activeSection} goToSection={goToSection} t={t} />

      {activeSection === "multi-device" ? (
        <SessionHome
          onSessionStarted={data => setActiveSession(data)}
          loggedUser={loggedUser}
          onBack={() => setActiveSection("home")}
        />
      ) : (
        <>
          <div className="portal-width" style={{ margin: "20px auto 0" }}>
            <div
              style={{
                background: "linear-gradient(135deg, #073b70 0%, #1765b5 100%)",
                borderRadius: 14,
                padding: "16px 24px",
                color: "white",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                boxShadow: "0 6px 18px rgba(7, 59, 112, 0.15)",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                  🌐 Multi-Device Diplomatic Room
                </h3>
                <p style={{ margin: "4px 0 0 0", fontSize: 13, opacity: 0.9 }}>
                  Connect multiple devices to the same session with real-time bidirectional interpretation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => goToSection("multi-device")}
                style={{
                  background: "white",
                  color: "#073b70",
                  fontWeight: 700,
                  fontSize: 13,
                  padding: "10px 18px",
                  borderRadius: 8,
                  border: 0,
                  cursor: "pointer",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.15)",
                }}
              >
                Launch Multi-Device Session →
              </button>
            </div>
          </div>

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
            riskClass={riskClass}
            riskLabel={riskLabel}
            sessionHistory={sessionHistory}
          />
        </>
      )}

      <SettingsModal
        showSettings={showSettings}
        setShowSettings={setShowSettings}
        t={t}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        portalLanguage={portalLanguage}
        handlePortalLanguage={handlePortalLanguage}
        languages={languages}
        selectedLanguages={selectedLanguages}
        toggleLanguage={toggleLanguage}
        decreaseFont={decreaseFont}
        resetFont={resetFont}
        increaseFont={increaseFont}
      />

      <footer className="portal-footer">
        <div className="portal-width footer-inner">
          <div className="nic">
            <span>Ayush Singh</span>
          </div>

          <div className="footer-text">
            <strong>Sugam Samvaad</strong>

            <span>
              This project is developed as a prototype for real-time multilingual interpretation.
            </span>

            <span>
              Inspired by Digital India and the vision of a more connected world.
            </span>
          </div>

          <div className="digital-india">
            <strong>Digital India</strong>
            <span>Power To Empower</span>
          </div>

          <div className="footer-government">
            ☸

            <span>
              भारत सरकार<br />
              Government of India
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default PortalWorkspace;