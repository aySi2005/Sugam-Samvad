import { useEffect, useRef } from "react";
import { PORTAL_LANGUAGE_OPTIONS } from "../data/portalData";

function SettingsModal({
  showSettings,
  setShowSettings,
  t,
  darkMode,
  setDarkMode,
  portalLanguage,
  handlePortalLanguage,
  languages,
  selectedLanguages,
  toggleLanguage,
  decreaseFont,
  resetFont,
  increaseFont,
}) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (showSettings && dialog && !dialog.open) dialog.showModal();
  }, [showSettings]);

  if (!showSettings) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      className="settings-overlay"
      aria-label={t.settings}
      onClose={() => setShowSettings(false)}
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          event.currentTarget.close();
        }
      }}
    >
      <div className="settings-panel">
        <div className="settings-header">
          <h2>{t.settings}</h2>
          <button
            type="button"
            className="settings-close"
            onClick={() => dialogRef.current?.close()}
            aria-label={t.close}
          >
            ×
          </button>
        </div>

        <div className="settings-group">
          <h3>{t.accessibility}</h3>

          <div className="settings-row">
            <button type="button" onClick={decreaseFont} aria-label="Decrease text size">A−</button>
            <button type="button" onClick={resetFont} aria-label="Reset text size">A</button>
            <button type="button" onClick={increaseFont} aria-label="Increase text size">A+</button>
          </div>
        </div>

        <div className="settings-group">
          <h3>{t.language}</h3>

          <select
            className="settings-select"
            aria-label={t.language}
            value={portalLanguage}
            onChange={event => handlePortalLanguage(event.target.value)}
          >
            {Object.entries(PORTAL_LANGUAGE_OPTIONS).map(([code, label]) => (
              <option key={code} value={code} lang={code}>{label}</option>
            ))}
          </select>
        </div>

        <div className="settings-group">
          <h3>Appearance</h3>

          <div className="settings-row">
            <button
              type="button"
              className={!darkMode ? "selected" : ""}
              onClick={() => setDarkMode(false)}
            >
              ☀ {t.light}
            </button>

            <button
              type="button"
              className={darkMode ? "selected" : ""}
              onClick={() => setDarkMode(true)}
            >
              ◐ {t.dark}
            </button>
          </div>
        </div>

        <div className="settings-group">
          <h3>Translation languages</h3>

          <div className="settings-row">
            {languages.map(language => (
              <button
                key={language}
                type="button"
                className={selectedLanguages.includes(language) ? "selected" : ""}
                onClick={() => toggleLanguage(language)}
              >
                {language}
              </button>
            ))}
          </div>
        </div>
      </div>
    </dialog>
  );
}

export default SettingsModal;
