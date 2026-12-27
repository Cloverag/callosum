"""HTTP Q&A is session-gated and does not take clearance from the client."""

from fastapi.testclient import TestClient

from meridian.api.main import app


def test_ask_route_is_registered():
    paths = app.openapi()["paths"]
    assert "/api/ask" in paths
    assert "post" in paths["/api/ask"]


def test_ask_without_a_session_is_not_success():
    response = TestClient(app, raise_server_exceptions=False).post(
        "/api/ask", json={"question": "Why did we reject Pricing Model B?"}
    )
    assert response.status_code in (401, 403, 503)
    assert response.status_code != 200


def test_demo_impersonation_is_absent_from_openapi():
    """A disabled (or enabled) selector must not advertise itself in the spec."""
    paths = app.openapi()["paths"]
    assert not any(p.startswith("/auth/demo") for p in paths)


def test_a_cited_fact_leads_to_the_passage_that_holds_its_quote():
    from meridian.api.ask import cite_passages

    passages = ["Raj: I approve it.", "Marcus: I am against\nrejecting it."]
    facts = ['Marcus —OPPOSED→ Reject B  (evidence: "I am against rejecting it.")', "path: Raj —APPROVED→ Reject B", 'Ana —MADE→ C  (evidence: "Not in any passage")']
    said = lambda text: cite_passages(text, facts, passages)  # noqa: E731
    assert said("Marcus was against it [3].") == "Marcus was against it [2]."
    assert said("Both【1†L2-L3】【3†L1】, and [Source 1, 3]") == "Both【1†L2-L3】【2†L1】, and [Source 1, 2]"
    # Nothing to lead to: no link of the path is listed with its words, and 9 is nobody's number.
    assert said("[4] [5] [9] in 2026 [sic]") == "[4] [5] [9] in 2026 [sic]"


def test_a_chain_of_facts_leads_to_the_passages_of_its_links():
    from meridian.api.ask import cite_passages

    passages = ["Lunch.", "Raj: that replaces the March one.", "Ana: agreed in May."]
    facts = [
        'New —SUPERSEDES→ Old  (evidence: "that replaces the March one")', 'New —MADE_IN→ May  (evidence: "agreed in May")',
        'w —MADE_IN→ May  (evidence: "Lunch.")', "path: Old ←SUPERSEDES— New —MADE_IN→ May", "path: Old ←ABOUT— New",
    ]
    said = lambda text: cite_passages(text, facts, passages)  # noqa: E731
    assert said("It replaced the old one [7].") == "It replaced the old one [2, 3]."  # not Lunch: "w" is not "New"
    assert said("It is about the old one [8].") == "It is about the old one [8]."
