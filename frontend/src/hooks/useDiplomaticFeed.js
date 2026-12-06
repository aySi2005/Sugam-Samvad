import { useState } from "react";
import archive from "../data/announcementArchive.json";
import { portalRequest } from "../services/portalApi";
import { usePortalResource } from "./usePortalResource";

const UPDATES_PATH = "/api/diplomatic-updates";
const POLL_MS = 60_000;

const bySection = section => archive.filter(item => item.source_section === section).slice(0, 5);
const archiveHome = {
  sections: {
    pressReleases: bySection("Press Releases"),
    speeches: bySection("Speeches & Statements"),
    briefings: bySection("Media Briefings"),
  },
};
const categories = [...new Set(archive.map(item => item.category).filter(Boolean))].sort();
const countries = [...new Set(archive.map(item => item.country).filter(Boolean))].sort();

function archiveResults(params) {
  const query = (params.get("query") || "").trim().toLocaleLowerCase();
  const filters = ["category", "country", "source_section"].filter(field => params.get(field));
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(params.get("page_size")) || 9));
  const updates = archive.filter(item =>
    filters.every(field => item[field] === params.get(field)) &&
    (!query || [item.title, item.summary, item.country].join(" ").toLocaleLowerCase().includes(query)),
  );
  const totalPages = Math.ceil(updates.length / pageSize);
  const page = Math.min(requestedPage, Math.max(1, totalPages));
  return {
    updates: updates.slice((page - 1) * pageSize, page * pageSize),
    total: updates.length,
    page,
    totalPages,
    categories,
    countries,
  };
}

export const getArchivedAnnouncement = id => archive.find(item => item.id === id);

export async function readDiplomaticResource(path, { signal }) {
  const data = await portalRequest(path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    cache: "no-store",
  });
  const expected = path.endsWith("/homepage") ? data?.sections : path.includes("?") ? data?.updates : data?.source_url;
  if (!expected) throw new Error("Official announcements are unavailable");
  return data;
}

export function useDiplomaticFeed(path, filterParams) {
  const feed = usePortalResource(path, undefined, 0, POLL_MS, readDiplomaticResource);
  const [checking, setChecking] = useState(false);

  const refresh = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await portalRequest(UPDATES_PATH + "/refresh", {
        method: "POST",
        signal: AbortSignal.timeout(16_000),
      });
    } catch {
      // The directory fetch can still recover if the refresh request failed.
    } finally {
      setChecking(false);
      feed.retry();
    }
  };

  return {
    ...feed,
    data: feed.data || (filterParams ? archiveResults(filterParams) : archiveHome),
    archiveOnly: !feed.data,
    checking,
    refresh,
  };
}
