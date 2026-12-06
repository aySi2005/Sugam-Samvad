from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
import threading
from urllib.parse import urljoin, urlparse

import pycountry
import requests
from bs4 import BeautifulSoup

from app.services import storage

logger = logging.getLogger(__name__)

MEA_ROOT = "https://www.mea.gov.in"
PM_ROOT = "https://www.pmindia.gov.in"
USER_AGENT = "SugamSamvad/1.0 (official public announcement index)"
SYNC_INTERVAL_SECONDS = 300
MANUAL_CHECK_INTERVAL_SECONDS = 60
ARCHIVE_PATH = Path(__file__).resolve().parent.parent / "data" / "mea_archive.json"

MEA_PUBLICATIONS = (
    ("press-releases", 51, "Press Releases"),
    ("speeches-statements", 50, "Speeches & Statements"),
    ("media-briefings", 49, "Media Briefings"),
    ("bilateral-documents", 53, "Bilateral/Multilateral Documents"),
    ("media-advisory", 60, "Media Advisory"),
    ("interviews", 52, "Interviews"),
)

COUNTRY_ALIASES = {
    "usa": "United States",
    "us": "United States",
    "uk": "United Kingdom",
    "uae": "United Arab Emirates",
    "russia": "Russian Federation",
    "south korea": "Korea, Republic of",
    "north korea": "Korea, Democratic People's Republic of",
    "vietnam": "Viet Nam",
    "syria": "Syrian Arab Republic",
    "laos": "Lao People's Democratic Republic",
    "bolivia": "Bolivia, Plurinational State of",
    "tanzania": "Tanzania, United Republic of",
    "moldova": "Moldova, Republic of",
    "venezuela": "Venezuela, Bolivarian Republic of",
}

COUNTRIES = tuple(pycountry.countries)
SYNC_LOCK = threading.Lock()
DATE_FORMATS = (
    "%d %B, %Y",
    "%d %B %Y",
    "%d %b, %Y",
    "%d %b %Y",
    "%B %d, %Y",
    "%b %d, %Y",
)


def _parse_date(value: str | None) -> str | None:
    cleaned = re.sub(r"\s+", " ", (value or "").strip())
    for date_format in DATE_FORMATS:
        try:
            return datetime.strptime(cleaned, date_format).date().isoformat()
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(cleaned.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return None


def _category_for(title: str, source_section: str) -> str:
    lowered = title.lower()
    if source_section in {"Media Briefings", "Video Briefings", "Media Advisory"}:
        return "Media Briefings"
    if "joint commission" in lowered or "jcm" in lowered:
        return "Joint Commission Meetings"
    if "strategic partnership" in lowered or "strategic cooperation" in lowered:
        return "Strategic Partnerships"
    if "summit" in lowered:
        return "International Summits"
    if "visit" in lowered:
        return "Foreign Visits"
    if re.search(r"\b(agreement|agreements|memorandum of understanding|mous?|treaty)\b", lowered):
        return "Diplomatic Agreements"
    if re.search(r"\b(quad|asean|g20|brics|iora|sco|multilateral|united nations)\b", lowered):
        return "Multilateral Meetings"
    if any(term in lowered for term in ("bilateral", "foreign office consultation", "joint working group", "ministerial meeting")):
        return "Bilateral Meetings"
    if "relations" in lowered or source_section == "Bilateral/Multilateral Documents":
        return "International Relations"
    if source_section in {"Speeches & Statements", "Interviews"}:
        return source_section
    return "Press Releases"


def _find_country(tags: list[str], title: str) -> str:
    candidates = [*tags, title]
    for candidate in candidates:
        normalized = candidate.strip()
        if not normalized:
            continue
        alias = COUNTRY_ALIASES.get(normalized.lower())
        try:
            country = pycountry.countries.lookup(alias or normalized)
            country_name = getattr(country, "common_name", country.name)
            if country_name != "India":
                return country_name
        except LookupError:
            pass

    lowered_title = title.lower()
    for country in sorted(COUNTRIES, key=lambda item: len(item.name), reverse=True):
        if country.alpha_2 == "IN":
            continue
        names = [country.name, getattr(country, "common_name", "")]
        if any(name and re.search(rf"(?<!\w){re.escape(name.lower())}(?!\w)", lowered_title) for name in names):
            return getattr(country, "common_name", country.name)
    return ""


def parse_mea_listing(
    html: str | bytes,
    source_section: str,
    base_url: str = MEA_ROOT,
) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser", from_encoding="utf-8" if isinstance(html, bytes) else None)
    updates = []

    for item in soup.select(".pressReleaseList .pressRelesastBox, .pressRelesastBox"):
        link = item.select_one(".pressTitle a[href]") or item.select_one("a[href]")
        if link is None:
            continue

        title = link.get_text(" ", strip=True)
        source_url = urljoin(base_url, link.get("href", ""))
        parsed_url = urlparse(source_url)
        if not title or parsed_url.scheme != "https" or parsed_url.hostname not in {"www.mea.gov.in", "mea.gov.in"}:
            continue

        tags = [
            tag.get_text(" ", strip=True)
            for tag in item.select('a[href="javascript:void(0);"]')
            if tag.get_text(" ", strip=True)
        ]
        date_node = item.select_one(".date, time")
        publication_date = _parse_date(date_node.get_text(" ", strip=True) if date_node else "")
        if not publication_date:
            continue

        updates.append({
            "source_url": source_url,
            "source_name": "Ministry of External Affairs (MEA)",
            "source_section": source_section,
            "category": _category_for(title, source_section),
            "title": title,
            "summary": "",
            "content": "",
            "publication_date": publication_date,
            "country": _find_country(tags, title),
            "tags": tags,
            "image_url": None,
            "is_featured": False,
        })

    return updates


def parse_pm_slides(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    slides = []

    for link in soup.select(".home-slider .mslide a[href], .mslide a[href]"):
        source_url = urljoin(PM_ROOT, link.get("href", ""))
        if urlparse(source_url).hostname not in {"www.pmindia.gov.in", "pmindia.gov.in"}:
            continue

        title = (link.get("title") or link.get_text(" ", strip=True)).strip()
        if not title or title.lower() == "no title":
            continue

        image_match = re.search(r"url\(['\"]?(.*?)['\"]?\)", link.get("style", ""))
        image_url = urljoin(PM_ROOT, image_match.group(1)) if image_match else ""
        if urlparse(image_url).hostname not in {"www.pmindia.gov.in", "pmindia.gov.in"}:
            continue

        slides.append({
            "source_url": source_url,
            "source_name": "Prime Minister's Office (PMO India)",
            "source_section": "PM India",
            "category": _category_for(title, "PM India"),
            "title": title,
            "summary": "",
            "content": "",
            "publication_date": None,
            "country": _find_country([], title),
            "tags": [],
            "image_url": image_url,
            "is_featured": True,
        })

    return slides


def _fetch_page(session: requests.Session, url: str) -> BeautifulSoup:
    response = session.get(url, timeout=(4, 6))
    response.raise_for_status()
    return BeautifulSoup(response.content, "html.parser")


def _pm_detail_metadata(session: requests.Session, slide: dict) -> dict:
    try:
        soup = _fetch_page(session, slide["source_url"])
    except requests.RequestException as error:
        logger.warning("PM India article fetch failed: %s", error)
        return slide

    date_node = soup.select_one(".share_date, .date, time")
    if date_node:
        slide["publication_date"] = _parse_date(date_node.get_text(" ", strip=True))

    return slide


def load_official_archive() -> None:
    if ARCHIVE_PATH.is_file():
        storage.upsert_diplomatic_updates(json.loads(ARCHIVE_PATH.read_text(encoding="utf-8")), replace=False)


def _refresh_due(minimum_age: int) -> bool:
    if not minimum_age:
        return True
    last_attempt = storage.get_update_sync_state()["last_attempt_at"]
    if not last_attempt:
        return True
    try:
        elapsed = datetime.now(timezone.utc) - datetime.fromisoformat(last_attempt)
        return elapsed.total_seconds() >= minimum_age
    except (TypeError, ValueError):
        return True


def refresh_if_stale(force: bool = False, *, manual: bool = False) -> dict | None:
    minimum_age = (MANUAL_CHECK_INTERVAL_SECONDS if manual else SYNC_INTERVAL_SECONDS) if not force else 0
    if not _refresh_due(minimum_age):
        return None
    if not SYNC_LOCK.acquire(blocking=False):
        return {"started": False, "reason": "sync already running"}
    try:
        if not _refresh_due(minimum_age):
            return None
        return _sync_official_sources()
    finally:
        SYNC_LOCK.release()


def _fetch_mea_listing(publication: tuple[str, int, str]) -> tuple[str, list[dict]]:
    path, publication_id, section = publication
    with requests.Session() as session:
        session.headers.update({"User-Agent": USER_AGENT})
        try:
            response = session.get(
                urljoin(MEA_ROOT, "/FrontEnd/FetchPublicationListingData"),
                params={
                    "publicationId": publication_id,
                    "KeywordName": "",
                    "SortBy": "new",
                    "page": 1,
                    "PageSize": 20,
                    "DateRange": "",
                    "IsInternalMEA": "false",
                    "PLngId": 1,
                },
                headers={"Referer": urljoin(MEA_ROOT, f"/{path}")},
                timeout=(4, 8),
            )
            response.raise_for_status()
            return section, parse_mea_listing(response.content, section)
        except requests.RequestException as error:
            logger.warning("Official MEA listing refresh failed (%s): %s", section, error)
            return section, []


def _fetch_pm_articles() -> list[dict]:
    with requests.Session() as session:
        session.headers.update({"User-Agent": USER_AGENT})
        try:
            homepage = _fetch_page(session, f"{PM_ROOT}/en/")
        except requests.RequestException as error:
            logger.warning("Official PM India slider refresh failed: %s", error)
            return []
        slides = [
            item for item in parse_pm_slides(str(homepage))
            if item["country"] or item["category"] in {
                "International Summits", "Multilateral Meetings", "Strategic Partnerships",
            }
        ]
        return [item for item in (_pm_detail_metadata(session, slide) for slide in slides[:4]) if item["publication_date"]]


def _sync_official_sources() -> dict:
    updates = []
    errors = []
    with ThreadPoolExecutor(max_workers=4) as executor:
        pm_job = executor.submit(_fetch_pm_articles)
        for section, records in executor.map(_fetch_mea_listing, MEA_PUBLICATIONS):
            if records:
                updates.extend(records)
            else:
                errors.append(section)
        if updates:
            storage.upsert_diplomatic_updates(updates)
        storage.record_update_sync(
            "Unavailable sections: " + ", ".join(errors) if errors else None,
            succeeded=bool(updates),
        )
        pm_articles = pm_job.result()
        if pm_articles:
            storage.upsert_diplomatic_updates(pm_articles)
    return {"started": True, "fetched": len(updates) + len(pm_articles), "errors": errors}


def sync_state() -> dict:
    return {**storage.get_update_sync_state(), "refreshing": SYNC_LOCK.locked()}
