import { useEffect, useState } from "react";
import { FEATURED_DIPLOMACY } from "../data/featuredDiplomacy";
import { getArchivedAnnouncement, readDiplomaticResource, useDiplomaticFeed } from "../hooks/useDiplomaticFeed";
import { usePortalResource } from "../hooks/usePortalResource";
import { formatPublicationDate } from "../services/portalApi";
import { announcementLink, portalLink } from "../services/portalRoutes";
import PageHero from "./PageHero";

const SECTIONS = [
  { key: "pressReleases", label: "Press Releases" },
  { key: "speeches", label: "Speeches & Statements" },
];

const syncTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

function Carousel() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const count = FEATURED_DIPLOMACY.length;
  const item = FEATURED_DIPLOMACY[index];

  useEffect(() => {
    if (paused || hovered || focused) return;
    const timer = window.setInterval(() => setIndex(value => (value + 1) % count), 6000);
    return () => window.clearInterval(timer);
  }, [paused, hovered, focused, count]);

  const select = value => {
    setIndex(value);
    setPaused(true);
  };

  return (
    <section
      className="dip-hero"
      aria-label="Featured diplomatic announcements"
      aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div className="dip-hero-stage" aria-live={paused ? "polite" : "off"}>
        <article className="dip-hero-slide" key={item.id}>
          <picture>
            <source media="(max-width: 700px)" srcSet={"/diplomatic/" + item.id + "-small.webp"} />
            <img
              src={"/diplomatic/" + item.id + ".webp"}
              alt={item.image_alt}
              loading="lazy"
              style={{ objectPosition: item.image_position + " center" }}
            />
          </picture>
          <div className="dip-hero-shade" />
          <div className="dip-wrap dip-hero-inner">
            <div className="dip-hero-copy">
              <div className="dip-hero-meta">
                <span>{item.category}</span>
                <time dateTime={item.publication_date}>{formatPublicationDate(item.publication_date)}</time>
              </div>
              <h2>{item.title}</h2>
              <p>{item.summary}</p>
              <a className="dip-button dip-button-light" href={announcementLink(item.id)}>Read more</a>
            </div>
          </div>
          <span className="dip-photo-credit">Photo · PMO India</span>
        </article>
      </div>
      <div className="dip-carousel-controls">
        <button className="dip-carousel-previous" type="button" onClick={() => select((index + count - 1) % count)} aria-label="Previous slide">Previous</button>
        <div className="dip-carousel-dots" role="group" aria-label="Choose a slide">
          {FEATURED_DIPLOMACY.map((slide, position) => (
            <button
              type="button"
              key={slide.id}
              aria-label={slide.title}
              aria-current={position === index ? "true" : undefined}
              onClick={() => select(position)}
            />
          ))}
        </div>
        <button className="dip-carousel-next" type="button" onClick={() => select((index + 1) % count)} aria-label="Next slide">Next</button>
        <button type="button" onClick={() => setPaused(value => !value)}>{paused ? "Play" : "Pause"}</button>
      </div>
    </section>
  );
}

function DateLabel({ value }) {
  return <time dateTime={value || undefined}>{formatPublicationDate(value)}</time>;
}

function NewsItem({ item }) {
  return (
    <article className="dip-news-item">
      <div className="dip-item-meta">
        <DateLabel value={item.publication_date} />
        <span>{item.source_section}</span>
        {item.country && <span>{item.country}</span>}
      </div>
      <h3><a href={announcementLink(item.id)}>{item.title}</a></h3>
      {item.summary && <p>{item.summary}</p>}
    </article>
  );
}

function FeedStatus({ feed }) {
  const { data, archiveOnly, pending, error, checking, refresh } = feed;
  const sync = data.sync;
  const busy = checking || Boolean(sync?.refreshing);
  const lastChecked = new Date(sync?.last_success_at || "");
  let message = "Official MEA announcements";
  if (busy || (archiveOnly && pending)) {
    message = archiveOnly
      ? "Showing saved announcements while we check for updates."
      : "Checking the official MEA listings…";
  } else if (archiveOnly) {
    message = "Showing the saved MEA archive while the live feed is unavailable.";
  } else if (error) {
    message = "Showing the last loaded announcements. A live refresh is unavailable.";
  } else if (sync?.enabled === false) {
    message = "Official MEA archive · Automatic checks are paused.";
  } else if (sync?.last_error) {
    message = "Showing the latest available records. Some official listings could not be checked.";
  } else if (!Number.isNaN(lastChecked.getTime())) {
    message = "Last synced with the MEA on " + syncTime.format(lastChecked);
  }

  return (
    <div className="dip-feed-status">
      <p role="status">{message}</p>
      {sync?.enabled !== false && (
        <button type="button" className="dip-button dip-button-outline" disabled={busy} onClick={refresh}>
          {busy ? "Checking…" : "Check for updates"}
        </button>
      )}
    </div>
  );
}

export function DiplomaticHome() {
  const feed = useDiplomaticFeed("/api/diplomatic-updates/homepage");
  const { data, pending } = feed;
  const [selectedSection, setSelectedSection] = useState(SECTIONS[0]);
  const items = data?.sections?.[selectedSection.key]?.slice(0, 3) || [];
  const latestBriefing = data.sections?.briefings?.[0];

  return (
    <>
      <figure className="dip-wrap dip-home-quote">
        <img
          src="/diplomatic/pm-modi-portrait.webp"
          width="448"
          height="269"
          alt=""
          loading="lazy"
        />
        <blockquote>
          <p>The Global South is today in the front row of global crises, but in the back row of decision-making.</p>
        </blockquote>
        <figcaption>
          <span>Narendra Modi · 18th BRICS Summit · <DateLabel value="2026-09-12" /></span>
          <a className="dip-button dip-button-outline" href="https://www.pmindia.gov.in/en/news_updates/pms-opening-remarks-during-the-18th-brics-summit-session-inclusive-global-governance-and-strengthening/" target="_blank" rel="noreferrer">Read the speech</a>
        </figcaption>
      </figure>
      <section className="dip-home-news" aria-labelledby="diplomatic-dispatches">
        <div className="dip-wrap">
          <div className="dip-section-head">
            <h2 id="diplomatic-dispatches">Diplomatic Updates</h2>
            <a className="dip-text-link" href={portalLink("updates")}>View all diplomatic updates</a>
          </div>
          <div className="dip-home-news-grid">
            <div className="dip-news-list">
              <div className="dip-news-tabs" role="group" aria-label="Announcement type">
                {SECTIONS.map(section => (
                  <button
                    key={section.key}
                    type="button"
                    aria-pressed={selectedSection.key === section.key}
                    onClick={() => setSelectedSection(section)}
                  >
                    {section.label}
                  </button>
                ))}
              </div>
              <FeedStatus feed={feed} />
              <ul aria-label={selectedSection.label}>
                {items.map(item => (
                  <li key={item.id}>
                    <DateLabel value={item.publication_date} />
                    <a href={announcementLink(item.id)}>{item.title}</a>
                  </li>
                ))}
              </ul>
              {!pending && items.length === 0 && <p className="dip-status">No announcements are available in this section.</p>}
              <a className="dip-text-link" href={portalLink("updates", { source_section: selectedSection.label })}>View all {selectedSection.label}</a>
            </div>
            <section className="dip-video-briefings" aria-labelledby="video-briefings-heading">
              <div className="dip-video-heading">
                <h3 id="video-briefings-heading">Video Briefings</h3>
                <a className="dip-text-link" href="https://www.mea.gov.in/video-briefings" target="_blank" rel="noreferrer">View all videos</a>
              </div>
              <a className="dip-video-preview" href="https://www.youtube.com/watch?v=lNPfwCj7K4I" target="_blank" rel="noreferrer">
                <div className="dip-video-image">
                  <img src="/diplomatic/mea-briefing-2026-12-04.webp" width="480" height="270" alt="" loading="lazy" />
                  <span aria-hidden="true">▶</span>
                </div>
                <p>Featured MEA video briefing</p>
                <DateLabel value="2026-12-04" />
              </a>
              {latestBriefing && (
                <p className="dip-latest-briefing">
                  <DateLabel value={latestBriefing.publication_date} />{" · "}
                  <a href={announcementLink(latestBriefing.id)}>{latestBriefing.title}</a>
                </p>
              )}
              <a className="dip-text-link" href={portalLink("updates", { source_section: "Media Briefings" })}>Browse briefing transcripts</a>
            </section>
          </div>
        </div>
      </section>
      <Carousel />
    </>
  );
}

export function DiplomaticUpdates({ params }) {
  const query = params.get("query") || "";
  const category = params.get("category") || "";
  const country = params.get("country") || "";
  const sourceSection = params.get("source_section") || "";
  const requestedPage = Number(params.get("page"));
  const page = Number.isInteger(requestedPage) ? Math.min(100000, Math.max(1, requestedPage)) : 1;
  const filters = { query, category, country, source_section: sourceSection };
  const apiParams = new URLSearchParams({ ...filters, page: String(page), page_size: "9" });
  const feed = useDiplomaticFeed("/api/diplomatic-updates?" + apiParams, apiParams);
  const { data } = feed;
  const displayedPage = data.page || page;
  const destinations = [...new Set([...(data.countries || []), ...(country ? [country] : [])])].sort();
  const categories = [...new Set([...(data.categories || []), ...(category ? [category] : [])])].sort();

  const filter = values => {
    window.location.assign(portalLink("updates", { ...filters, ...values }));
  };

  return (
    <>
      <PageHero title="Diplomatic Updates" label="Official announcements">
        <p>Press releases, statements and briefings from India’s Ministry of External Affairs.</p>
      </PageHero>
      <div className="dip-wrap dip-inner-page">
        <form className="dip-filters" onSubmit={event => {
          event.preventDefault();
          filter({ query: new FormData(event.currentTarget).get("query").trim() });
        }}>
          <label className="dip-search-field">
            <span>Search announcements</span>
            <input type="search" name="query" key={query} defaultValue={query} maxLength={160} placeholder="Search by title, topic or country" />
          </label>
          <label>
            <span>Category</span>
            <select aria-label="Category" value={category} onChange={event => filter({ category: event.target.value })}>
              <option value="">All categories</option>
              {categories.map(item => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label>
            <span>Country</span>
            <select aria-label="Country" value={country} onChange={event => filter({ country: event.target.value })}>
              <option value="">All countries</option>
              {destinations.map(item => <option key={item}>{item}</option>)}
            </select>
          </label>
          <button type="submit" className="dip-button">Search</button>
        </form>
        <FeedStatus feed={feed} />
        <div className="dip-results-head">
          <div>
            {sourceSection && <strong>{sourceSection}</strong>}
            <span aria-live="polite">{data.total} {data.total === 1 ? "announcement" : "announcements"}</span>
          </div>
          {Object.values(filters).some(Boolean) && <a className="dip-text-link" href={portalLink("updates")}>Clear filters</a>}
        </div>
        {data.updates.length ? (
          <div className="dip-results">
            {data.updates.map(item => <NewsItem key={item.id} item={item} />)}
          </div>
        ) : (
          <div className="dip-empty">
            <h2>{Object.values(filters).some(Boolean) ? "No matching announcements" : "No official updates available"}</h2>
            <p>{Object.values(filters).some(Boolean) ? "Try a different search or clear the filters." : "The official archive will appear here after a source refresh."}</p>
          </div>
        )}
        {data.totalPages > 1 && (
          <nav className="dip-pagination" aria-label="Announcement pages">
            {displayedPage > 1 && <a className="dip-button dip-button-outline" href={portalLink("updates", { ...filters, page: displayedPage - 1 })}>Previous</a>}
            <span>Page {displayedPage} of {data.totalPages}</span>
            {displayedPage < data.totalPages && <a className="dip-button dip-button-outline" href={portalLink("updates", { ...filters, page: displayedPage + 1 })}>Next</a>}
          </nav>
        )}
      </div>
    </>
  );
}

export function AnnouncementDetails({ id }) {
  const featured = FEATURED_DIPLOMACY.find(item => item.id === id);
  const archived = getArchivedAnnouncement(id);
  const { data, pending, error, retry } = usePortalResource(
    /^\d+$/.test(id) ? "/api/diplomatic-updates/" + id : null, undefined, 0, 0, readDiplomaticResource,
  );
  const item = featured || archived || data;

  return (
    <>
      <PageHero title={item?.title || "Diplomatic announcement"} label={item?.category}>
        {item && (
          <div className="dip-item-meta">
            <DateLabel value={item.publication_date} />
            <span>{item.source_name}</span>
            {item.source_section && item.source_section !== item.category && <span>{item.source_section}</span>}
            {item.country && <span>{item.country}</span>}
          </div>
        )}
      </PageHero>
      <div className="dip-wrap dip-article dip-inner-page">
        <a className="dip-text-link" href={portalLink("updates")}>Back to Diplomatic Updates</a>
        {pending && <p className="dip-status" role="status">Loading the announcement…</p>}
        {error && error.status !== 404 && <div className="dip-status" role="alert">The announcement could not be loaded. <button type="button" className="dip-text-link" onClick={retry}>Try again</button></div>}
        {!item && !pending && (!error || error.status === 404) && <p className="dip-status">Announcement unavailable.</p>}
        {item && (
          <article>
            {featured && (
              <figure>
                <img src={"/diplomatic/" + item.id + ".webp"} alt={item.image_alt} />
                <figcaption>Photo · Prime Minister’s Office, India</figcaption>
              </figure>
            )}
            {item.summary && <p className="dip-article-lead">{item.summary}</p>}
            {item.content && <p>{item.content}</p>}
            {!item.summary && !item.content && <p>Read the original publication on the issuing institution’s website.</p>}
            {item.tags?.length > 0 && <p className="dip-article-tags">{item.tags.join(" · ")}</p>}
            <a className="dip-button" href={item.source_url} target="_blank" rel="noreferrer">Read the official publication</a>
          </article>
        )}
      </div>
    </>
  );
}

export function AboutPortal() {
  return (
    <>
      <PageHero title="About DiplomAI" label="The project">
        <p>Sugam Samvaad is an independent portal for reading official diplomatic announcements, interpreting multilingual discussions and reviewing ambiguous wording.</p>
      </PageHero>
      <div className="dip-wrap dip-article dip-inner-page dip-about">
        <section>
          <h2>Official sources</h2>
          <p>The Ministry of External Affairs is the primary source for the announcement index. Featured stories use credited Prime Minister’s Office photographs. Each entry links to the issuing institution with its original publication date.</p>
        </section>
        <section>
          <h2>Interpretation and analysis</h2>
          <p>Live Interpretation provides transcripts, translations and listening options in ten languages. Ambiguity Analysis uses language rules and comparison checks to flag text for human review. Contextual possibilities are presented as interpretations.</p>
          <a className="dip-button" href={portalLink("live")}>Open Live Interpretation</a>
        </section>
      </div>
    </>
  );
}
