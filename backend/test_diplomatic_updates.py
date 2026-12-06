from datetime import datetime, timedelta, timezone

import requests
from fastapi.testclient import TestClient

from app.main import app
from app.services import storage
from app.services import diplomatic_updates
from app.services.diplomatic_updates import parse_mea_listing, parse_pm_slides


def test_mea_listing_parser_preserves_official_source_and_date():
    html = """
    <div class="pressReleaseList">
      <div class="pressRelesastBox">
        <span class="date">05 December, 2026</span>
        <h3 class="pressTitle">
          <a href="/press-releases?dtl/42028/india_angola_jcm">
            2nd round of India – Angola Joint Commission Meeting (JCM)
          </a>
        </h3>
        <a href="javascript:void(0);">Angola</a>
        <a href="javascript:void(0);">External Affairs Minister</a>
      </div>
    </div>
    """

    updates = parse_mea_listing(
        html.encode("utf-8"),
        source_section="Press Releases",
        base_url="https://www.mea.gov.in",
    )

    assert len(updates) == 1
    assert updates[0]["title"] == "2nd round of India – Angola Joint Commission Meeting (JCM)"
    assert updates[0]["publication_date"] == "2026-12-05"
    assert updates[0]["category"] == "Joint Commission Meetings"
    assert updates[0]["country"] == "Angola"
    assert updates[0]["source_url"] == "https://www.mea.gov.in/press-releases?dtl/42028/india_angola_jcm"


def test_pm_slider_parser_keeps_distinct_official_images_and_links():
    html = """
    <div class="home-slider">
      <div class="mslide">
        <a class="xyz" href="https://www.pmindia.gov.in/en/news_updates/remarks/"
           title="PM remarks" style='background-image:url("https://www.pmindia.gov.in/image-one.jpg")'>
          <span>PM remarks</span>
        </a>
      </div>
      <div class="mslide">
        <a class="xyz" href="https://www.pmindia.gov.in/en/news_updates/visit/"
           title="Official visit" style='background-image:url("https://www.pmindia.gov.in/image-two.jpg")'>
          <span>Official visit</span>
        </a>
      </div>
    </div>
    """

    slides = parse_pm_slides(html)

    assert [slide["title"] for slide in slides] == ["PM remarks", "Official visit"]
    assert slides[0]["image_url"].endswith("image-one.jpg")
    assert slides[1]["image_url"].endswith("image-two.jpg")
    assert slides[0]["source_url"] != slides[1]["source_url"]


def test_official_updates_are_deduplicated_and_filterable(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "updates.sqlite")
    storage.initialize()

    first = {
        "source_url": "https://www.mea.gov.in/press-releases?dtl/1",
        "source_name": "MEA",
        "source_section": "Press Releases",
        "category": "Bilateral Meetings",
        "title": "India-Angola Joint Commission Meeting",
        "summary": "",
        "content": "",
        "publication_date": "2026-12-05",
        "country": "Angola",
        "tags": ["Angola"],
        "image_url": None,
    }
    storage.upsert_diplomatic_updates([first])
    storage.upsert_diplomatic_updates([{**first, "title": "Updated official title"}])

    result = storage.get_diplomatic_updates(
        category="Bilateral Meetings",
        country="Angola",
        query="official title",
        page=1,
        page_size=10,
    )

    assert result["total"] == 1
    assert result["updates"][0]["title"] == "Updated official title"
    assert result["updates"][0]["source_name"] == "MEA"


def test_official_source_outage_preserves_dates_and_throttles_retry(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "updates-offline.sqlite")
    storage.initialize()
    diplomatic_updates.load_official_archive()
    before = storage.get_diplomatic_updates()
    storage.record_update_sync()
    last_success = storage.get_update_sync_state()["last_success_at"]

    def unavailable(*_args, **_kwargs):
        raise requests.Timeout("test source unavailable")

    monkeypatch.setattr(diplomatic_updates.requests.Session, "get", unavailable)
    result = diplomatic_updates.refresh_if_stale(force=True)

    assert result["fetched"] == 0
    assert storage.get_diplomatic_updates() == before
    state = storage.get_update_sync_state()
    assert state["last_success_at"] == last_success
    assert state["last_error"]
    assert diplomatic_updates.refresh_if_stale() is None


def test_manual_refresh_fetches_new_announcements_and_respects_cooldown(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "updates-refresh.sqlite")
    monkeypatch.setenv("DIPLOMAI_SYNC_UPDATES", "true")
    storage.initialize()
    diplomatic_updates.load_official_archive()
    record = storage.get_diplomatic_updates(page_size=1)["updates"][0]
    newest = {**record, "source_url": "https://www.mea.gov.in/press-releases?dtl/999999", "title": "New official announcement", "publication_date": "2026-12-07"}
    calls = []

    def fetch(section):
        calls.append(section)
        return section[2], [newest]

    monkeypatch.setattr(diplomatic_updates, "_fetch_mea_listing", fetch)
    monkeypatch.setattr(diplomatic_updates, "_fetch_pm_articles", lambda: [])
    storage.record_update_sync()
    previous = datetime.now(timezone.utc) - timedelta(seconds=90)
    with storage._connect() as connection:
        connection.execute("UPDATE diplomatic_update_sync SET last_attempt_at = ?", (previous.isoformat(),))

    assert diplomatic_updates.refresh_if_stale() is None
    with TestClient(app) as client:
        response = client.post("/api/diplomatic-updates/refresh")
        assert response.status_code == 200
        assert not response.json()["sync"]["refreshing"]
        directory = client.get("/api/diplomatic-updates?page_size=1")
        assert directory.headers["cache-control"] == "no-store"
        assert directory.json()["updates"][0]["title"] == newest["title"]
        client.post("/api/diplomatic-updates/refresh")
    assert len(calls) == len(diplomatic_updates.MEA_PUBLICATIONS)

    storage.upsert_diplomatic_updates([{**record, "title": "Revised official title"}])
    diplomatic_updates.load_official_archive()
    assert storage.get_diplomatic_update(record["id"])["title"] == "Revised official title"
