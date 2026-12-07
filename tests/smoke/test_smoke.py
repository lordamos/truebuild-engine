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
