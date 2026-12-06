import { useState } from "react";
import { portalRequest } from "../services/portalApi";
import { LANGUAGE_CODES } from "../data/portalData";
import DeviceCheck from "./DeviceCheck";

export default function SessionJoin({ onSessionJoined, onCancel, workspace }) {
  const [language, setLanguage] = useState("en");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const code = fields.get("code").trim().toUpperCase();
    if (!/^SS-[A-Z0-9]{6}$/.test(code) || !fields.get("name").trim()) {
      setMessage("Enter the session code and your name.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const data = await portalRequest("/api/interpretation-sessions/" + encodeURIComponent(code) + "/join", {
        token: workspace?.accessToken,
        body: { participant_name: fields.get("name").trim(), participant_language: language },
      });
      onSessionJoined(data);
    } catch (error) {
      setMessage(error.status === 403 ? "This room requires a signed-in participant." : "Unable to join. Check the room code and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="dip-meeting-panel dip-meeting-form">
      <form onSubmit={submit}>
        <label>Session code<input name="code" placeholder="SS-ABC123" maxLength={10} autoCapitalize="characters" required /></label>
        <label>Participant name<input name="name" defaultValue={workspace?.name || ""} maxLength={100} required /></label>
        <label>Listening language<select value={language} onChange={event => setLanguage(event.target.value)}>
          {Object.entries(LANGUAGE_CODES).map(([name, code]) => <option value={code} key={code}>{name}</option>)}
        </select></label>
        {message && <p className="dip-status" role="status">{message}</p>}
        <div className="dip-meeting-actions">
          <button className="dip-button" disabled={busy}>{busy ? "Joining…" : "Join session"}</button>
          <button className="dip-button dip-button-outline" type="button" onClick={onCancel}>Back</button>
        </div>
      </form>
      <DeviceCheck key={language} languageCode={language} allowExternal={false} />
    </section>
  );
}
