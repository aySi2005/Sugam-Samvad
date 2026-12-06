import { useState } from "react";
import { LANGUAGE_CODES } from "../data/portalData";
import { portalRequest } from "../services/portalApi";
import { saveText } from "../services/download";
import { usePortalResource } from "../hooks/usePortalResource";
import DeviceCheck from "./DeviceCheck";
import RoomOptionsFields from "./RoomOptionsFields";

const LANGUAGES = Object.entries(LANGUAGE_CODES);

function LanguageOptions({ omit }) {
  return LANGUAGES.filter(([, code]) => code !== omit).map(([name, code]) => <option value={code} key={code}>{name}</option>);
}

function RoomPolicy({ options, onSave }) {
  const [draft, setDraft] = useState(options);
  return (
    <form onSubmit={event => { event.preventDefault(); onSave(draft); }}>
      <RoomOptionsFields options={draft} onChange={setDraft} />
      <button className="dip-button" type="submit">Save room settings</button>
    </form>
  );
}

function Glossary({ entries, onSave }) {
  const [rows, setRows] = useState(() => entries.map(entry => ({ ...entry, key: crypto.randomUUID() })));
  const [reuse, setReuse] = useState(false);
  const update = (key, name, value) => setRows(current => current.map(row => row.key === key ? { ...row, [name]: value } : row));
  return (
    <form onSubmit={event => {
      event.preventDefault();
      onSave({ entries: rows.map(({ original, preferred, source, target }) => ({ original, preferred, source, target })), reuse });
    }}>
      <p className="dip-feed-date">Add delegate names, titles and approved terms for each language pair.</p>
      {rows.map((row, index) => (
        <fieldset className="dip-glossary-row" key={row.key}>
          <legend>Term {index + 1}</legend>
          <label>Original language<select value={row.source} onChange={e => update(row.key, "source", e.target.value)}><LanguageOptions /></select></label>
          <label>Original term<input dir="auto" value={row.original} maxLength={120} required onChange={e => update(row.key, "original", e.target.value)} /></label>
          <label>Target language<select value={row.target} onChange={e => update(row.key, "target", e.target.value)}><LanguageOptions /></select></label>
          <label>Approved wording<input dir="auto" value={row.preferred} maxLength={120} required onChange={e => update(row.key, "preferred", e.target.value)} /></label>
          <button className="dip-text-link" type="button" onClick={() => setRows(current => current.filter(item => item.key !== row.key))}>Remove term</button>
        </fieldset>
      ))}
      <label className="dip-inline-label"><input type="checkbox" checked={reuse} onChange={e => setReuse(e.target.checked)} /> Use this glossary in my future rooms</label>
      <div className="dip-meeting-actions">
        <button type="button" className="dip-button dip-button-outline" disabled={rows.length >= 80} onClick={() => {
          setRows(current => [...current, { key: crypto.randomUUID(), original: "", preferred: "", source: "en", target: "he" }]);
        }}>Add term</button>
        <button className="dip-button" type="submit">Save glossary</button>
      </div>
    </form>
  );
}

export default function RoomTools({ code, token, participantToken, isHost, state, onState, language }) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState("");
  const [draftItems, setDraftItems] = useState(null);
  const base = "/api/interpretation-sessions/" + encodeURIComponent(code);
  const access = { token, participantToken };
  const options = state.options;
  const canExport = isHost || options.transcript_access === "participants";

  const run = async action => {
    setNotice("");
    setBusy(true);
    try { await action(); }
    catch (error) {
      setNotice(error.status === 422 ? "Check the entries or room settings and try again." : error.status ? error.message : "This action is temporarily unavailable.");
    } finally { setBusy(false); }
  };

  return (
    <section className="dip-meeting-panel dip-room-tools" aria-label="Meeting tools" aria-busy={busy}>
      <p className="dip-room-policy" role="status">
        {options.recording ? "Saving transcript" : "Transcript storage paused"} · {options.external_processing ? "Online speech recognition and translation allowed" : "Online speech recognition and translation off"} · {options.transcript_access === "host" ? "Saved material for host only" : "Saved material available to joined participants"}
      </p>
      {options.retention_hours > 0 && <p className="dip-feed-date">Retention {options.retention_hours / 24} {options.retention_hours === 24 ? "day" : "days"}</p>}
      <DeviceCheck key={language} languageCode={language === "auto" ? "en" : language} allowExternal={options.external_processing} />
      <fieldset disabled={busy} className="dip-tool-actions">
        {isHost && (
          <>
            <details>
              <summary>Confidentiality and recording settings</summary>
              <RoomPolicy key={JSON.stringify(options)} options={options} onSave={data => run(async () => {
                const updated = await portalRequest(base + "/options", { ...access, method: "PUT", body: data });
                onState(updated);
                setNotice("Room settings saved.");
              })} />
            </details>
            <details>
              <summary>Meeting glossary</summary>
              <Glossary key={JSON.stringify(state.glossary)} entries={state.glossary} onSave={data => run(async () => {
                const updated = await portalRequest(base + "/glossary", { ...access, method: "PUT", body: data });
                onState(updated);
                setNotice("Glossary saved.");
              })} />
            </details>
            <details>
              <summary>Review and approve minutes</summary>
              <button type="button" className="dip-button dip-button-outline" onClick={() => run(async () => {
                const data = await portalRequest(base + "/minutes/draft", access);
                setDraftItems(data.items);
                setMinutes(data.approved?.text ?? data.items.map(item => item.category + " [Statement " + item.statementId + "]\n" + item.text).join("\n\n"));
              })}>Draft from saved statements</button>
              {draftItems && (
                <form onSubmit={event => {
                  event.preventDefault();
                  void run(async () => {
                    await portalRequest(base + "/minutes", { ...access, method: "PUT", body: { text: minutes } });
                    setNotice("Approved minutes are available under the room’s access policy.");
                  });
                }}>
                  {draftItems.length > 0
                    ? <ul>{draftItems.map(item => <li key={item.statementId}>
                      <button type="button" className="dip-text-link" onClick={() => document.getElementById("room-statement-" + item.statementId)?.scrollIntoView({ block: "center" })}>
                        {item.category} · Statement {item.statementId}
                      </button> <span dir="auto">{item.text}</span>
                    </li>)}</ul>
                    : <p className="dip-feed-date">No candidate decisions, commitments or actions were found. Enter reviewed notes below.</p>}
                  <label>Reviewed minutes<textarea required dir="auto" rows={7} maxLength={12000} value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
                  <button className="dip-button" type="submit">Approve minutes</button>
                </form>
              )}
            </details>
          </>
        )}
        {canExport && <div className="dip-meeting-actions">
          <button type="button" className="dip-button dip-button-outline" onClick={() => run(async () => {
            const data = await portalRequest(base + "/transcript", access);
            saveText(data.transcript, code + "-transcript.txt");
          })}>Download saved transcript</button>
          <button type="button" className="dip-button dip-button-outline" onClick={() => run(async () => {
            const data = await portalRequest(base + "/minutes", access);
            if (!data.minutes) { setNotice("No approved minutes are available yet."); return; }
            saveText(data.minutes.text, code + "-minutes.txt");
          })}>Download approved minutes</button>
        </div>}
      </fieldset>
      {notice && <p className="dip-status" role="status">{notice}</p>}
    </section>
  );
}

export function TranslationEditor({ code, token, statement, onSaved, onClose }) {
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const path = "/api/interpretation-sessions/" + encodeURIComponent(code) + "/statements/" + statement.id + "/translation";
  const { data, pending, error, retry } = usePortalResource(path, token);
  const fallback = LANGUAGES.find(([, code]) => code !== data?.sourceLanguage)?.[1];
  const language = choice || (statement.textLanguage !== data?.sourceLanguage && LANGUAGES.some(([, code]) => code === statement.textLanguage) ? statement.textLanguage : fallback);

  return (
    <div className="dip-meeting-panel dip-meeting-form">
      <h3>Correct translation</h3>
      {pending && <p role="status">Loading statement…</p>}
      {error && <p role="status">Statement unavailable. <button type="button" className="dip-text-link" onClick={retry}>Reload</button></p>}
      {data && (
        <form onSubmit={async event => {
          event.preventDefault();
          const text = new FormData(event.currentTarget).get("text").trim();
          if (!text) return;
          setSaving(true);
          setNotice("");
          try {
            const update = await portalRequest(path, { token, method: "PUT", body: { language, text, revision: data.revision } });
            onSaved(update);
          } catch (error) {
            setNotice(error.status === 409 ? "This statement was changed. Reload it before saving again." : "The correction could not be saved.");
          } finally { setSaving(false); }
        }}>
          <p dir="auto">{data.original}</p>
          <label>Translation language<select value={language} onChange={event => setChoice(event.target.value)}>
            <LanguageOptions omit={data.sourceLanguage} />
          </select></label>
          <label>Corrected translation<textarea key={language + data.revision} defaultValue={data.translations[language] || ""} name="text" required maxLength={5000} dir="auto" rows={3} /></label>
          <button className="dip-button" disabled={saving}>Save correction</button>
        </form>
      )}
      {notice && <p role="status">{notice} <button type="button" className="dip-text-link" onClick={retry}>Reload statement</button></p>}
      <button className="dip-text-link" type="button" onClick={onClose}>Close editor</button>
    </div>
  );
}
