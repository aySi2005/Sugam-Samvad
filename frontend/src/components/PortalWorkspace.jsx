import SettingsModal from "./SettingsModal";
import { PORTAL_LANGUAGE_OPTIONS } from "../data/portalData";
import { portalLink } from "../services/portalRoutes";
import "./Portal.css";

function HomeMasthead() {
  return (
    <div className="dip-home-masthead">
      <div className="dip-wrap dip-home-masthead-inner">
        <figure className="dip-pm">
          <img src="/diplomatic/pm-modi.webp" width="329" height="372" alt="Narendra Modi" />
          <figcaption>
            <strong>Narendra Modi</strong>
            <span>Prime Minister of India</span>
            <a href="https://www.pmindia.gov.in/en/image-gallery/" target="_blank" rel="noreferrer">Photo · PMO India</a>
          </figcaption>
        </figure>
        <div className="dip-home-brand">
          <img src="/diplomatic/india-flag.webp" width="200" height="134" alt="Flag of India" />
          <h1>Sugam Samvaad</h1>
          <p>Real-Time Multilingual Interpretation Portal</p>
        </div>
        <div className="dip-home-motto">
          <p lang="sa-Latn">Vasudhaiva<br />Kutumbakam</p>
          <span>The World Is One Family</span>
        </div>
      </div>
    </div>
  );
}

function PortalWorkspace({
  children,
  route,
  updateQuery,
  loggedUser,
  listening,
  signOut,
  darkMode,
  setDarkMode,
  fontScale,
  decreaseFont,
  resetFont,
  increaseFont,
  t,
  showSettings,
  setShowSettings,
  portalLanguage,
  handlePortalLanguage,
  languages,
  selectedLanguages,
  toggleLanguage,
}) {
  const current = route === "announcement" ? "updates" : route;
  const isHome = current === "home";
  const nav = [
    ["home", t.home],
    ["live", portalLanguage === "en" ? "Live Interpretation" : t.realtime],
    ["sessions", t.multiDevice || "Multi-Device Sessions"],
    ["analysis", t.risk === "Risk Analysis" ? "Ambiguity Analysis" : t.risk],
    ["updates", "Diplomatic Updates"],
    ["about", "About DiplomAI"],
  ];

  return (
    <div
      className={"sugam-shell dip-shell " + (darkMode ? "theme-dark" : "theme-light") + (isHome ? " dip-home-shell" : "")}
      style={{ "--dip-font-scale": fontScale }}
    >
      <button className="dip-skip" type="button" onClick={() => document.getElementById("portal-content")?.focus()}>
        Skip to content
      </button>
      <header className="dip-site-header">
        <div className="dip-header-inner dip-masthead">
          <a className="dip-brand" href={portalLink("home")} lang="en">
            <img className="dip-brand-emblem" src="/diplomatic/emblem-of-india.svg" width="38" height="61" alt="State Emblem of India" />
            <span><small>DiplomAI</small><strong>Sugam Samvaad</strong></span>
          </a>
          <form className="dip-header-search" role="search" aria-label="Diplomatic updates" onSubmit={event => {
            event.preventDefault();
            const query = new FormData(event.currentTarget).get("query").trim();
            window.location.hash = portalLink("updates", { query });
          }}>
            <input
              key={route + ":" + updateQuery}
              type="search"
              name="query"
              aria-label="Search diplomatic updates"
              placeholder="Search diplomatic updates"
              maxLength={160}
              defaultValue={updateQuery}
            />
            <button type="submit" aria-label={t.search}>
              <span className="dip-search-icon" aria-hidden="true" />
            </button>
          </form>
          <div className="dip-header-tools" role="group" aria-label="Portal tools">
            {loggedUser ? (
              <div className="dip-account">
                <bdi title={loggedUser.name || loggedUser.email}>{loggedUser.name || loggedUser.email}</bdi>
                <button type="button" className="dip-header-control" onClick={signOut}>Sign out</button>
              </div>
            ) : current !== "signin" && (
              <a className="dip-header-control" href={portalLink("signin", { next: current })}>Sign in</a>
            )}
            <label className="dip-header-language">
              <span aria-hidden="true"><span lang="hi">अ</span> A</span>
              <select value={portalLanguage} onChange={event => handlePortalLanguage(event.target.value)} aria-label={t.language}>
                {Object.entries(PORTAL_LANGUAGE_OPTIONS).map(([code, label]) => (
                  <option key={code} value={code} lang={code}>{label}</option>
                ))}
              </select>
            </label>
            <button type="button" className="dip-header-control dip-header-settings" onClick={() => setShowSettings(true)} aria-label={t.settings} title={t.settings}>
              <span aria-hidden="true">⚙︎</span>
            </button>
          </div>
        </div>
        <nav className="dip-nav" aria-label="Main navigation">
          <div className="dip-header-inner dip-nav-inner">
            {nav.map(([section, label]) => (
              <a
                key={section}
                href={portalLink(section)}
                className={section === "live" ? "dip-nav-live" : undefined}
                aria-current={current === section ? "page" : undefined}
              >
                {label}
                {section === "live" && listening && <span className="dip-nav-recording">Recording</span>}
              </a>
            ))}
          </div>
        </nav>
      </header>
      <main id="portal-content" tabIndex={-1} className="dip-content">
        {isHome && <HomeMasthead />}
        {children}
      </main>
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
      <footer className="dip-footer">
        <div className="dip-wrap dip-footer-inner">
          <div>
            <strong>Sugam Samvaad</strong>
            <p>Independent diplomatic interpretation project by Ayush Singh.</p>
            <p><a href="https://www.mea.gov.in/images/Emblem_of_India.svg" target="_blank" rel="noreferrer">State Emblem artwork</a> · Ministry of External Affairs</p>
          </div>
          <nav aria-label="Footer navigation">
            <a href={portalLink("about")}>About DiplomAI</a>
            <a href="https://www.mea.gov.in/press-releases" target="_blank" rel="noreferrer">Ministry of External Affairs</a>
            <a href="https://www.pmindia.gov.in/en/" target="_blank" rel="noreferrer">PM India</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export default PortalWorkspace;
