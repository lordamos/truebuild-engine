"""Fast, deterministic smoke tests for TrueBuild Engine and Credit Acceleration CRM."""

from __future__ import annotations

import json
import urllib.error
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
        page.wait_for_selector("text=Multi-Bank Stacking Sequence Planner", timeout=10000)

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


def test_credit_crm_fcra_rounds_tactics_and_diff_flow(browser: Browser, credit_crm_url: str) -> None:
    req = urllib.request.Request(
        f"{credit_crm_url}/api/clients",
        data=json.dumps(
            {
                "firstName": "Dispute",
                "lastName": "Tester",
                "email": "",
                "companyName": "Apex Ventures LLC",
                "plan": "A",
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10.0) as resp:
        assert resp.status == 201
        client_id = json.loads(resp.read().decode("utf-8"))["data"]["id"]

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        # Seed conflicting 3-bureau negative items on the client for Comparator verification
        patch_req = urllib.request.Request(
            f"{credit_crm_url}/api/clients/{client_id}",
            data=json.dumps(
                {
                    "creditProfile": {
                        "currentScores": {},
                        "targetScore": 750,
                        "reportText": "",
                        "debtAccounts": [],
                        "negativeItems": [
                            {
                                "id": "neg-eq",
                                "type": "COLLECTION",
                                "bureau": "Equifax",
                                "creditor": "Midland Credit",
                                "accountNumber": "8821",
                                "balance": 800,
                                "impactScore": 5,
                                "disputeStrategy": "FORMAL_FCRA",
                            },
                            {
                                "id": "neg-ex",
                                "type": "COLLECTION",
                                "bureau": "Experian",
                                "creditor": "Midland Credit",
                                "accountNumber": "8821",
                                "balance": 950,
                                "impactScore": 5,
                                "disputeStrategy": "FORMAL_FCRA",
                            },
                        ],
                    }
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="PATCH",
        )
        with urllib.request.urlopen(patch_req, timeout=5.0) as resp:
            assert resp.status == 200

        # Persist a tactic checklist checkbox via API & verify in Step 2 UI
        tactic_key = "FCRA_FORMAL_DISPUTE::Use full official reports (such as annualcreditreport.com) rather than summary monitoring apps alone"
        tactic_req = urllib.request.Request(
            f"{credit_crm_url}/api/clients/{client_id}/fcra-session/tactics",
            data=json.dumps({"checkedTacticSteps": {tactic_key: True}}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="PUT",
        )
        with urllib.request.urlopen(tactic_req, timeout=5.0) as resp:
            assert resp.status == 200

        # Create Round #1 and test Baseline Snapshot Capture + Audit
        round_req = urllib.request.Request(
            f"{credit_crm_url}/api/clients/{client_id}/fcra-session/rounds",
            data=json.dumps(
                {
                    "bureau": "Experian",
                    "angleType": "FCRA_FORMAL_DISPUTE",
                    "deliveredDate": "2026-11-01",
                    "extended45DayWindow": True,
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(round_req, timeout=5.0) as resp:
            assert resp.status == 201
            round_data = json.loads(resp.read().decode("utf-8"))["data"]["round"]
        assert round_data["investigationWindowDays"] == 45
        assert round_data["investigationDueDate"] == "2026-12-16"
        assert round_data["trackingArchiveDueDate"] == "2027-02-14"

        page.goto(f"{credit_crm_url}/#/client/{client_id}", wait_until="networkidle", timeout=15000)
        page.get_by_role("button", name="FCRA 5-Step Engine").click()
        page.wait_for_selector("text=FCRA 5-Step Deletion", timeout=10000)
        page.wait_for_selector("text=3-Bureau Tradeline Discrepancy Comparator", timeout=10000)
        page.get_by_role("button", name="Stage Factual Dispute").first.wait_for(state="visible", timeout=10000)
        page.get_by_role("button", name="Stage Factual Dispute").first.click()
        page.wait_for_selector("text=1 / 3 ready", timeout=10000)

        page.locator("button:has-text('3. 30-Day Clock')").click()
        page.wait_for_selector("text=Dispute Round Queue & Next-Round Builder (1)", timeout=10000)
        page.wait_for_selector("text=Round #1", timeout=10000)
        page.get_by_role("button", name="Next Round (#2)").click()
        page.wait_for_selector("text=Save Round #2", timeout=10000)
        page.wait_for_selector("text=1 / 3 ready", timeout=10000)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()
        urllib.request.urlopen(
            urllib.request.Request(f"{credit_crm_url}/api/clients/{client_id}", method="DELETE"),
            timeout=5.0,
        ).close()


def test_credit_crm_has_no_demo_client(credit_crm_url: str) -> None:
    # Demo seeding was removed for production: the endpoint must not exist
    # and must never create a client record.
    req = urllib.request.Request(
        f"{credit_crm_url}/api/clients/seed-demo", data=b"", method="POST"
    )
    try:
        urllib.request.urlopen(req, timeout=5.0)
        raise AssertionError("Expected seed-demo endpoint to be gone")
    except urllib.error.HTTPError as err:
        assert err.code in (404, 405)


def test_credit_crm_auth_login_and_monitoring_sync(
    browser: Browser, auth_credit_crm_url: str
) -> None:
    # 1. Verify /api/health reports production-mode enforcement (demo & simulation disabled)
    with urllib.request.urlopen(f"{auth_credit_crm_url}/api/health", timeout=5.0) as resp:
        assert resp.status == 200
        health = json.loads(resp.read().decode("utf-8"))
        assert health["authRequired"] is True
        assert health["demoEnabled"] is False
        assert health["simulatedDispatchAllowed"] is False
        assert health["productionReady"] is True
        assert not any("COMPANY_EIN" in b or "MONITORING_PROVIDER" in b or "Mailjet" in b or "LetterStream" in b for b in health["blockers"])
        assert health["integrityPassed"] is True
        assert health["monitoringMode"] == "UNCONFIGURED"

    for path in ["/api/clients", "/api/monitoring/status"]:
        try:
            urllib.request.urlopen(f"{auth_credit_crm_url}{path}", timeout=5.0)
            raise AssertionError(f"Expected 401 for unauthenticated GET {path}")
        except urllib.error.HTTPError as err:
            assert err.code == 401

    login_req = urllib.request.Request(
        f"{auth_credit_crm_url}/api/auth/login",
        data=json.dumps(
            {
                "email": "smoke-admin@sumthin3lse-test.local",
                "password": "smoke-pass-9481-verify",
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(login_req, timeout=5.0) as resp:
        token = json.loads(resp.read().decode("utf-8"))["data"]["token"]

    auth_headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    # Demo seeding route must not exist in production (404/405)
    try:
        urllib.request.urlopen(
            urllib.request.Request(
                f"{auth_credit_crm_url}/api/clients/seed-demo",
                data=b"{}",
                headers=auth_headers,
                method="POST",
            ),
            timeout=5.0,
        )
        raise AssertionError("Expected 404/405 when calling deleted seed-demo route")
    except urllib.error.HTTPError as err:
        assert err.code in (404, 405)
        err.close()

    # Placeholder EIN must be rejected (400)
    try:
        urllib.request.urlopen(
            urllib.request.Request(
                f"{auth_credit_crm_url}/api/clients",
                data=json.dumps(
                    {
                        "firstName": "Bad",
                        "lastName": "Ein",
                        "companyName": "Bad EIN LLC",
                        "ein": "XX-XXXXXXX",
                    }
                ).encode("utf-8"),
                headers=auth_headers,
                method="POST",
            ),
            timeout=5.0,
        )
        raise AssertionError("Expected 400 for placeholder EIN")
    except urllib.error.HTTPError as err:
        assert err.code == 400

    # Create a real client with valid EIN and negative items for dispute draft testing
    create_req = urllib.request.Request(
        f"{auth_credit_crm_url}/api/clients",
        data=json.dumps(
            {
                "firstName": "Prod",
                "lastName": "Client",
                "email": "prod.client@vanceadvisory.com",
                "companyName": "Prod Logistics LLC",
                "ein": "88-4192041",
                "serviceConnections": {"monitoring": {"provider": "IdentityIQ"}},
                "plan": "A",
            }
        ).encode("utf-8"),
        headers=auth_headers,
        method="POST",
    )
    with urllib.request.urlopen(create_req, timeout=5.0) as resp:
        assert resp.status == 201
        created_id = json.loads(resp.read().decode("utf-8"))["data"]["id"]

    with urllib.request.urlopen(
        urllib.request.Request(
            f"{auth_credit_crm_url}/api/clients/{created_id}",
            data=json.dumps(
                {
                    "creditProfile": {
                        "currentScores": {"experian": 620, "equifax": 635},
                        "targetScore": 750,
                        "reportText": "",
                        "debtAccounts": [],
                        "negativeItems": [
                            {
                                "id": "neg-prod-ex",
                                "type": "COLLECTION",
                                "bureau": "Experian",
                                "creditor": "Midland Credit",
                                "accountNumber": "8821",
                                "balance": 950,
                                "impactScore": 5,
                                "disputeStrategy": "FORMAL_FCRA",
                            }
                        ],
                    }
                }
            ).encode("utf-8"),
            headers=auth_headers,
            method="PATCH",
        ),
        timeout=5.0,
    ) as resp:
        assert resp.status == 200
        resp.read()

    # Generate a dispute draft first so letterstream/send reaches the dispatch pipeline
    with urllib.request.urlopen(
        urllib.request.Request(
            f"{auth_credit_crm_url}/api/clients/{created_id}/generate-custom-disputes",
            data=json.dumps({
                "targetBureaus": ["Experian"],
                "channel": "CERTIFIED_MAIL",
                "roundNumber": 1,
            }).encode("utf-8"),
            headers=auth_headers,
            method="POST",
        ),
        timeout=10.0,
    ) as resp:
        assert resp.status == 200
        gen_payload = json.loads(resp.read().decode("utf-8"))
        assert gen_payload["success"] is True
        assert len(gen_payload["data"]["letters"]) >= 1

    # Verify removed simulation route & unconfigured/simulated dispatch are blocked in production mode
    for blocked_path, payload, expected_codes in [
        (f"/api/clients/{created_id}/truebuild/simulate-cycle", {}, (404, 405)),
        (f"/api/clients/{created_id}/letterstream/send", {"letterId": "ALL", "simulate": True}, (422,)),
        (f"/api/clients/{created_id}/send-email", {"stage": "WELCOME", "simulate": True}, (422,)),
    ]:
        try:
            urllib.request.urlopen(
                urllib.request.Request(
                    f"{auth_credit_crm_url}{blocked_path}",
                    data=json.dumps(payload).encode("utf-8"),
                    headers=auth_headers,
                    method="POST",
                ),
                timeout=5.0,
            )
            raise AssertionError(f"Expected HTTP {expected_codes} for {blocked_path}")
        except urllib.error.HTTPError as err:
            assert err.code in expected_codes
            err.close()

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        page.goto(f"{auth_credit_crm_url}/#/", wait_until="networkidle", timeout=15000)
        page.wait_for_selector("text=Sign In to Credit CRM", timeout=10000)

        # Bad password rejected
        page.fill("#crm-login-email", "smoke-admin@sumthin3lse-test.local")
        page.fill("#crm-login-password", "wrong-password")
        page.get_by_role("button", name="Sign In").click()
        page.wait_for_selector("text=Invalid credentials", timeout=10000)

        # Valid login unlocks dashboard and monitoring/integrity bar (demo button hidden)
        page.fill("#crm-login-password", "smoke-pass-9481-verify")
        page.get_by_role("button", name="Sign In").click()
        page.wait_for_selector("text=Overseer Operations", timeout=10000)
        assert page.get_by_role("button", name="Load Demo Client").count() == 0
        page.wait_for_selector("text=1/1 monitoring connected · REPORT_PARSER", timeout=10000)
        page.wait_for_selector("text=Client EINs: 1/1", timeout=10000)
        page.wait_for_selector("text=Integrity: Passed", timeout=10000)

        # Trigger monitoring sync status update
        page.get_by_role("button", name="Sync Status").click()
        page.wait_for_selector("text=Last sync", timeout=10000)

        # Single-click navigation to Engine Config works cleanly
        page.get_by_role("button", name="Engine Config").click()
        page.wait_for_selector("text=Per-Client Services", timeout=10000)

        # Return to Dashboard: production build has no demo seeding UI
        page.get_by_role("button", name="Operations Dashboard").click()
        page.wait_for_selector("text=Overseer Operations", timeout=10000)
        assert page.get_by_role("button", name="Load Demo Client").count() == 0

        # Open real client record and generate dispute draft
        page.goto(f"{auth_credit_crm_url}/#/client/{created_id}", wait_until="networkidle", timeout=15000)
        page.wait_for_selector("text=Prod Client", timeout=10000)
        page.get_by_role("button", name="FCRA 5-Step Engine").click()
        page.get_by_role("button", name="Proceed to Step 2: Draft Documented Dispute").click()
        page.get_by_role("button", name="Regenerate 100% Customized Letters").click()
        page.wait_for_selector("text=Documented Consumer-Voice Dispute", timeout=10000)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        try:
            with urllib.request.urlopen(
                urllib.request.Request(
                    f"{auth_credit_crm_url}/api/clients/{created_id}",
                    headers=auth_headers,
                    method="DELETE",
                ),
                timeout=5.0,
            ) as resp:
                resp.read()
        except Exception:
            pass
        context.close()
