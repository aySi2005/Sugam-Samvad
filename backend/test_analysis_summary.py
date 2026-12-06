from fastapi.testclient import TestClient

from app.main import app
from app.services import storage
from app.services.ambiguity_analysis import compare_translations


def test_analysis_summary_uses_persisted_risk_results(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "analysis.sqlite")
    storage.initialize()

    session_id = storage.create_session("en", ["Hindi"], user_id=9)
    storage.save_segment(
        session_id,
        "We expect appropriate action soon.",
        {"Hindi": "उचित कार्रवाई"},
        {
            "risk_level": "medium",
            "risk_score": 5,
            "risk_categories": ["diplomatic_sensitivity"],
            "ambiguity": True,
            "ambiguity_score": 1,
            "ambiguous_terms": ["appropriate action"],
            "uncertainty": True,
            "uncertainty_terms": ["expect", "soon"],
            "attribution_risk": False,
            "attribution_terms": [],
            "escalatory_language": False,
            "escalatory_terms": [],
        },
    )

    summary = storage.get_analysis_summary(9)

    assert summary["totalStatements"] == 1
    assert summary["riskCounts"]["medium"] == 1
    assert summary["ambiguityCount"] == 1
    assert summary["uncertaintyCount"] == 1
    assert summary["categoryCounts"] == {"diplomatic_sensitivity": 1}
    assert summary["statements"][0]["transcript"] == "We expect appropriate action soon."


def test_review_comparison_detects_commitment_and_numeric_changes():
    arabic, hebrew = compare_translations("We might allocate 15%.", {
        "Arabic": "ربما نخصص ١٥٪.",
        "Hebrew": "חייבים להקצות 20%.",
    }, "en")

    assert not arabic["flagged"]
    assert hebrew["missingNumbers"] == ["15%"]
    assert hebrew["addedNumbers"] == ["20%"]
    assert hebrew["sourceModality"] == {"Tentative": ["might"]}
    assert hebrew["targetModality"] == {"Obligation or commitment": ["חייבים"]}


def test_review_endpoints_use_the_signed_in_account(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DB_PATH", tmp_path / "analysis-api.sqlite")
    storage.initialize()
    client = TestClient(app)

    def create_user(email):
        response = client.post("/api/signup", json={"name": "Reviewer", "email": email, "password": "review-test"})
        assert response.status_code == 200
        return {"Authorization": "Bearer " + response.json()["accessToken"]}

    primary = create_user("primary@example.test")
    another = create_user("secondary@example.test")
    assert client.get("/api/analysis/summary?user_id=1").status_code == 401
    statement = {
        "transcript": "We expect appropriate action within 15 days.",
        "target_language": "he",
        "translated_text": "אנו מצפים לפעולה מתאימה תוך 20 ימים.",
        "participants": "Trade delegates",
    }
    assert client.post("/api/analysis/reviews", headers=primary, json=statement).status_code == 201
    summary = client.get("/api/analysis/summary", headers=primary).json()
    assert summary["totalStatements"] == 1
    assert summary["translationUncertaintyCount"] == 1
    assert summary["trends"][0]["count"] == 1
    assert summary["statements"][0]["contextChecks"][0]["input"] == "Trade delegates"
    assert client.get("/api/analysis/summary?user_id=1", headers=another).json()["totalStatements"] == 0
    assert client.delete("/api/auth/session", headers=primary).status_code == 204
    assert client.get("/api/analysis/summary", headers=primary).status_code == 401
