"""Fast, deterministic smoke tests for TrueBuild Engine and Credit Acceleration CRM."""

from __future__ import annotations

import json
import urllib.request

from playwright.sync_api import Browser


def test_truebuild_health_endpoint(truebuild_url: str) -> None:
    with urllib.request.urlopen(f"{truebuild_url}/api/health", timeout=5.0) as resp:
        assert resp.status == 200
        payload = json.loads(resp.read().decode("utf-8"))
    assert payload["status"] == "healthy"
    assert payload["service"] == "TrueBuild Corporate Credit Engine"


def test_truebuild_auth_gate_renders(browser: Browser, truebuild_url: str) -> None:
    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        response = page.goto(f"{truebuild_url}/", wait_until="domcontentloaded", timeout=15000)
        assert response is not None
        assert response.status == 200
        assert "TrueBuild" in page.title()

        assert page.locator("#auth-gate").is_visible()
        assert page.locator("#form-login").is_visible()
        assert page.locator("#l-email").is_visible()
        assert page.locator("#l-pass").is_visible()

        page.click("#atab-register")
        assert page.locator("#form-register").is_visible()
        assert page.locator("#r-name").is_visible()
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()


def test_credit_crm_health_endpoint(credit_crm_url: str) -> None:
    with urllib.request.urlopen(f"{credit_crm_url}/api/health", timeout=5.0) as resp:
        assert resp.status == 200
        payload = json.loads(resp.read().decode("utf-8"))
    assert payload["status"] == "healthy"
    assert payload["service"] == "Credit Acceleration CRM"


def test_credit_crm_core_routes_render(browser: Browser, credit_crm_url: str) -> None:
    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    failed_api_responses: list[str] = []

    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on(
        "response",
        lambda res: failed_api_responses.append(f"{res.status} {res.url}")
        if "/api/" in res.url and res.status >= 500
        else None,
    )

    try:
        response = page.goto(f"{credit_crm_url}/", wait_until="networkidle", timeout=15000)
        assert response is not None
        assert response.status == 200
        page.wait_for_selector("text=TrueBuild", timeout=10000)

        for nav_label, expected_hash in [
            ("Client Intake", "#/new"),
            ("Covenant of Transparency", "#/covenant"),
            ("Engine Config", "#/settings"),
            ("Operations Dashboard", "#/"),
        ]:
            page.get_by_role("button", name=nav_label).click()
            page.wait_for_function(
                "expected => window.location.hash === expected",
                arg=expected_hash,
                timeout=10000,
            )
            page.wait_for_load_state("networkidle", timeout=10000)

        assert not failed_api_responses, f"5xx API responses: {failed_api_responses}"
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()


def test_credit_crm_funding_readiness_flow(browser: Browser, credit_crm_url: str) -> None:
    req = urllib.request.Request(
        f"{credit_crm_url}/api/clients",
        data=json.dumps(
            {
                "firstName": "Smoke",
                "lastName": "Tester",
                "email": "",
                "companyName": "Summit Logistics LLC",
                "plan": "A",
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10.0) as resp:
        assert resp.status == 201
        created = json.loads(resp.read().decode("utf-8"))
    client_id = created["data"]["id"]

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        page.goto(f"{credit_crm_url}/#/client/{client_id}", wait_until="networkidle", timeout=15000)
        page.get_by_role("button", name="Funding & Bank Stacking").click()
        page.wait_for_selector("text=Funding Readiness & Bank Stacking", timeout=10000)
        page.wait_for_selector("text=Fundability Score:", timeout=10000)

        page.get_by_role("button", name="Add Bank / CU").click()
        page.get_by_placeholder("e.g., Navy Federal Credit Union").fill("Navy Federal Credit Union")
        page.get_by_role("button", name="Save Relationship").click()
        page.wait_for_selector("text=Navy Federal Credit Union", timeout=10000)
        page.wait_for_selector("text=Low-5 Deposit Tier ($10k–$39k)", timeout=10000)

        with urllib.request.urlopen(
            f"{credit_crm_url}/api/clients/{client_id}/funding-readiness", timeout=5.0
        ) as resp:
            assert resp.status == 200
            fr_payload = json.loads(resp.read().decode("utf-8"))
        assert len(fr_payload["data"]["fundingReadiness"]["bankRelationships"]) == 1
        assert (
            fr_payload["data"]["fundingReadiness"]["bankRelationships"][0]["institutionName"]
            == "Navy Federal Credit Union"
        )
        evaluation = fr_payload["data"]["evaluation"]
        assert 0 <= evaluation["fundabilityScore"] <= 100
        assert isinstance(evaluation["blockers"], list)
        assert isinstance(evaluation["recommendations"], list)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()
        del_req = urllib.request.Request(
            f"{credit_crm_url}/api/clients/{client_id}",
            method="DELETE",
        )
        urllib.request.urlopen(del_req, timeout=5.0).close()
