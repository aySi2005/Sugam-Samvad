import { useState } from "react";
import SessionCreator from "./SessionCreator";
import SessionJoin from "./SessionJoin";
import SessionDetails from "./SessionDetails";
import { portalRequest } from "../services/portalApi";
import { portalLink } from "../services/portalRoutes";
import DeviceCheck from "./DeviceCheck";
import PageHero from "./PageHero";

export default function SessionHome({ onSessionStarted, workspace, workspaceStatus }) {
  const [view, setView] = useState("home");
  const [session, setSession] = useState(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");

  const handleSessionCreated = created => {
    setSession(created);
    setView("details");
  };

  const handleStartSession = async () => {
    if (!session || !workspace?.accessToken || joining) return;
    setJoining(true);
    setJoinError("");
    try {
      const data = await portalRequest("/api/interpretation-sessions/" + encodeURIComponent(session.sessionCode) + "/join", {
        token: workspace.accessToken,
        body: {
          participant_name: workspace.name || "Host",
          participant_language: "en",
        },
      });
      onSessionStarted({ ...data, type: "creator", session });
    } catch {
      setJoinError("The session was created, but the host could not connect. Try again using the same session code.");
    } finally {
      setJoining(false);
    }
  };

  if (view === "create") {
    return (
      <>
        <PageHero title="Create an interpretation room" label="Multi-Device Sessions">
          <p>Set how participants can join and how the room handles recordings.</p>
        </PageHero>
        <div className="dip-wrap dip-inner-page">
          {!workspace?.accessToken && workspaceStatus}
          <SessionCreator onSessionCreated={handleSessionCreated} onCancel={() => setView("home")} token={workspace?.accessToken} />
        </div>
      </>
    );
  }

  if (view === "join") {
    return (
      <>
        <PageHero title="Join an interpretation room" label="Multi-Device Sessions">
          <p>Enter your host’s code and choose a listening language.</p>
        </PageHero>
        <div className="dip-wrap dip-inner-page">
          <SessionJoin
            onSessionJoined={joined => onSessionStarted({ type: "participant", ...joined })}
            onCancel={() => setView("home")}
            workspace={workspace}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHero title="Multi-Device Sessions">
        <p>Share a session code or QR code so participants can receive translations on their own devices.</p>
      </PageHero>
      <div className="dip-wrap dip-inner-page">
        <div className="dip-session-options">
          <section>
            <h2>Host a session</h2>
            <p>Create a room and share its code with participants.</p>
            {!workspace?.accessToken && workspaceStatus}
            <button type="button" className="dip-button" disabled={!workspace?.accessToken} onClick={() => setView("create")}>Create session</button>
          </section>
          <section>
            <h2>Join a session</h2>
            <p>Enter the code from your host and choose a listening language.</p>
            <button type="button" className="dip-button dip-button-outline" onClick={() => setView("join")}>Join session</button>
          </section>
        </div>
        <DeviceCheck allowExternal={false} />
        <a className="dip-text-link" href={portalLink("live")}>Open single-device interpretation</a>
        {view === "details" && session && (
          <SessionDetails
            session={session}
            onStartSession={handleStartSession}
            joining={joining || !workspace?.accessToken}
            joinError={joinError}
            onClose={() => setView("home")}
          />
        )}
      </div>
    </>
  );
}
