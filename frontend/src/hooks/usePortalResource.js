import { useEffect, useState } from "react";
import { portalRequest } from "../services/portalApi";

export function usePortalResource(path, token, refreshKey = 0, pollMs = 0, fetchResource = portalRequest) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const request = [path, token].join("|");
  const key = [request, refreshKey, attempt].join("|");

  useEffect(() => {
    if (!path) return;

    const controller = new AbortController();
    fetchResource(path, { token, signal: controller.signal })
      .then(data => setResult({ key, request, data }))
      .catch(cause => {
        if (!controller.signal.aborted) setError({ key, cause });
      });

    return () => controller.abort();
  }, [fetchResource, key, path, request, token]);

  useEffect(() => {
    if (!path || !pollMs) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setAttempt(value => value + 1);
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [path, pollMs]);

  return {
    data: result?.request === request ? result.data : null,
    error: error?.key === key ? error.cause : null,
    pending: Boolean(path && result?.key !== key && error?.key !== key),
    retry: () => setAttempt(value => value + 1),
  };
}
