const SECTION_PATHS = {
  home: "/",
  updates: "/updates",
  live: "/interpretation",
  analysis: "/analysis",
  about: "/about",
  sessions: "/sessions",
  signin: "/sign-in",
};

export function portalLink(section, params) {
  const query = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value));
  return "#" + SECTION_PATHS[section] + (query.size ? "?" + query.toString() : "");
}

export function announcementLink(id) {
  return "#/updates/" + encodeURIComponent(id);
}

export function readPortalRoute(hash = window.location.hash) {
  const [path, search] = (hash.slice(1) || "/").split("?", 2);
  const params = new URLSearchParams(search);
  const detail = path.match(/^\/updates\/([a-z0-9-]+)$/i);
  if (detail) return { section: "announcement", id: detail[1], params };
  const match = Object.entries(SECTION_PATHS).find(([, value]) => path === value);
  return { section: match?.[0] || "home", params };
}
