import { useEffect, useState } from "react";
import { portalRequest } from "../services/portalApi";

const STORAGE_KEY = "sugamSamvadGuest";

function storeWorkspace(workspace) {
  try {
    if (workspace) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // The current workspace can still be used without browser storage.
  }
}

function readWorkspace() {
  try {
    const workspace = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
    return workspace?.accessToken && Date.parse(workspace.expiresAt) > Date.now() ? workspace : null;
  } catch {
    return null;
  }
}

export function useGuestWorkspace(enabled) {
  const [workspace, setWorkspace] = useState(readWorkspace);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || workspace) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await portalRequest("/api/auth/guest", { method: "POST", signal: controller.signal });
        if (!data?.accessToken) throw new Error("Guest workspace unavailable");
        if (!controller.signal.aborted) {
          storeWorkspace(data);
          setWorkspace(data);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, enabled, workspace]);

  const restart = () => {
    storeWorkspace(null);
    setWorkspace(null);
    setFailed(false);
    setAttempt(value => value + 1);
  };

  return { workspace, failed, restart };
}
