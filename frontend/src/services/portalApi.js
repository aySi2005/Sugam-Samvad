import { API_BASE } from "../config";

const RESPONSE_MESSAGES = {
  400: "Check the information you entered and try again.",
  401: "This workspace has expired.",
  403: "You don’t have access to this action.",
  404: "This item is unavailable.",
  409: "The information changed. Refresh and try again.",
  422: "Check the information you entered and try again.",
  429: "Too many requests. Try again shortly.",
};

export async function portalRequest(path, { signal, token, participantToken, body, method, responseType, cache } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (participantToken) headers["X-Participant-Token"] = participantToken;
  if (body) headers["Content-Type"] = "application/json";

  const response = await fetch(API_BASE + path, {
    method: method || (body ? "POST" : "GET"),
    headers,
    signal,
    cache,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const error = new Error(RESPONSE_MESSAGES[response.status] || "The service is temporarily unavailable. Try again shortly.");
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  return responseType === "blob" ? response.blob() : response.json();
}

const publicationDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function formatPublicationDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : publicationDate.format(date);
}
