import { useState } from "react";
import { portalRequest } from "../services/portalApi";
import RoomOptionsFields from "./RoomOptionsFields";
import { defaultRoomOptions } from "../data/roomOptions";

export default function SessionCreator({ onSessionCreated, onCancel, token }) {
  const [options, setOptions] = useState(defaultRoomOptions);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const title = fields.get("title").trim();
    if (!title) { setMessage("Enter a room title."); return; }
    setBusy(true);
    setMessage("");
    try {
      const data = await portalRequest("/api/interpretation-sessions", {
        token,
        body: { title, description: fields.get("description").trim(), options },
      });
      onSessionCreated(data.session);
    } catch (error) {
      setMessage(error.status === 401 ? "Reopen your workspace to host a room." : "The room could not be created. Try again shortly.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="dip-meeting-panel dip-meeting-form">
      <form onSubmit={submit}>
        <label>Session title<input name="title" maxLength={150} required /></label>
        <label>Description <textarea name="description" maxLength={1000} rows={2} /></label>
        <fieldset><legend>Confidentiality and recording</legend><RoomOptionsFields options={options} onChange={setOptions} /></fieldset>
        {message && <p className="dip-status" role="status">{message}</p>}
        <div className="dip-meeting-actions">
          <button className="dip-button" disabled={busy || !token}>{busy ? "Creating…" : "Create session"}</button>
          <button className="dip-button dip-button-outline" type="button" onClick={onCancel}>Back</button>
        </div>
      </form>
    </section>
  );
}
