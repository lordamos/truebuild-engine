"""Fast, deterministic smoke tests for TrueBuild Engine and Credit Acceleration CRM."""

from __future__ import annotations

import http.client
import json
import urllib.error
import urllib.parse
import urllib.request

from playwright.sync_api import Browser


def _post_json_keepalive(url: str, body: dict, headers: dict[str, str], timeout: float = 10.0) -> tuple[int, dict]:
    parsed = urllib.parse.urlparse(url)
    conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=timeout)
    try:
        conn.request("POST", parsed.path + (f"?{parsed.query}" if parsed.query else ""), json.dumps(body).encode("utf-8"), headers)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8")
        return resp.status, (json.loads(raw) if raw.strip().startswith("{") else {})
    finally:
        conn.close()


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


def test_credit_crm_document_upload_autofill_flow(browser: Browser, credit_crm_url: str, tmp_path) -> None:
    doc_path = tmp_path / "cp575_and_report.txt"
    doc_path.write_text(
        "\n".join([
            "Department of the Treasury - IRS CP 575",
            "Legal Name: Bayfront Advisory Partners LLC",
            "Managing Member: Avery Morales",
            "Employer Identification Number: 84-3910482",
            "Physical Address: 715 Harbor View Ave",
            "Clearwater, FL 33755",
            "Email: avery@bayfrontadvisory.com",
            "Phone: (727) 555-0192",
            "IdentityIQ Report Summary",
            "Equifax Credit Score: 651",
            "Experian: 644 | TransUnion: 658",
            "MIDLAND CREDIT MANAGEMENT",
            "Status: In Collections | Balance: $840 | Bureau: Experian",
        ]),
        encoding="utf-8",
    )

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    created_id: str | None = None

    try:
        # 1. Onboarding dropzone auto-fills Stage 1 + Stage 2 + Stage 3
        page.goto(f"{credit_crm_url}/#/new", wait_until="networkidle", timeout=15000)
        page.set_input_files("#doc-upload-onboarding", str(doc_path))
        page.wait_for_selector("text=Document Reader Results", timeout=10000)
        page.get_by_role("button", name="Discard preview").click()
        assert page.get_by_text("Document Reader Results").count() == 0
        page.set_input_files("#doc-upload-onboarding", str(doc_path))
        page.wait_for_selector("text=Document Reader Results", timeout=10000)
        page.get_by_role("button", name="Apply Selected Fields to Form").click()

        assert page.locator('input[placeholder="John"]').input_value() == "Avery"
        assert page.locator('input[placeholder="Smith"]').input_value() == "Morales"
        assert page.locator('input[placeholder="john@domain.com"]').input_value() == "avery@bayfrontadvisory.com"

        page.get_by_role("button", name="Continue Stage").click()
        assert page.locator('input[placeholder="Apex Ventures LLC"]').input_value() == "Bayfront Advisory Partners LLC"
        assert page.locator('input[placeholder="XX-XXXXXXX"]').input_value() == "84-3910482"

        page.get_by_role("button", name="Continue Stage").click()
        assert page.locator('input[placeholder="640"]').input_value() == "651"
        page.get_by_role("button", name="Continue Stage").click()
        page.get_by_role("button", name="Commit & Launch File").click()

        page.wait_for_url("**/#/client/*", timeout=10000)
        created_id = page.url.rsplit("/client/", 1)[-1]
        page.wait_for_selector("text=Avery Morales", timeout=10000)

        # 2. Client Dossier Documents & Auto-Fill tab + Stored Document Vault
        page.get_by_role("button", name="Documents & Auto-Fill").click()
        page.wait_for_selector("text=Stored Document Vault", timeout=10000)

        second_doc = tmp_path / "update_ein.txt"
        second_doc.write_text(
            "Legal Name: Bayfront Advisory Partners LLC\nEIN: 88-4192041\nEquifax Credit Score: 665\n",
            encoding="utf-8",
        )
        page.set_input_files("#doc-upload-client", str(second_doc))
        page.wait_for_selector("text=Document Reader Results", timeout=10000)
        page.get_by_role("button", name="Save & Auto-Fill Selected Areas").click()
        page.wait_for_selector("text=update_ein.txt", timeout=10000)
        page.wait_for_selector("text=EQ 665", timeout=10000)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()
        if created_id:
            with urllib.request.urlopen(
                urllib.request.Request(f"{credit_crm_url}/api/clients/{created_id}", method="DELETE"),
                timeout=5.0,
            ) as resp:
                resp.read()


def test_credit_crm_personal_credit_display_and_extraction(
    browser: Browser, credit_crm_url: str, tmp_path
) -> None:
    report_path = tmp_path / "full_personal_credit_report.txt"
    report_path.write_text(
        "\n".join(
            [
                "IdentityIQ Tri-Bureau Personal Credit Report",
                "Consumer Name:Jordan Rivera",
                "Date of Birth: 04/12/1988",
                "SSN: XXX-XX-7319",
                "Current Address: 900 Harbor Bluffs Dr, Palm Bay, FL 32905",
                "Employer: Atlantic Logistics Corp",
                "",
                "TransUnion | Experian | Equifax",
                "652 | 641 | 647",
                "",
                "Account: Chase Freedom Unlimited",
                "Credit Card | Status: Open / Current | Date Opened: 02/2019",
                "Balance: $1,000 | Credit Limit: $5,000 | APR: 19.99% | Monthly Payment: $35",
                "",
                "Account: Midland Credit Management",
                "Status: In Collections | Balance: $920 | DOFD: 05/2022 | Bureau: Experian",
                "",
                "Hard Inquiries",
                "02/15/2025 | Amex Bank | TransUnion",
            ]
        ),
        encoding="utf-8",
    )

    req = urllib.request.Request(
        f"{credit_crm_url}/api/clients",
        data=json.dumps(
            {
                "firstName": "Jordan",
                "lastName": "Rivera",
                "email": "",
                "companyName": "",
                "plan": "A",
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10.0) as resp:
        assert resp.status == 201
        created_id = json.loads(resp.read().decode("utf-8"))["data"]["id"]

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        page.goto(f"{credit_crm_url}/#/client/{created_id}", wait_until="networkidle", timeout=15000)
        page.wait_for_selector("text=Personal Credit Health, Revolving Limits & Account Ledger", timeout=10000)

        page.get_by_role("button", name="Documents & Auto-Fill").click()
        page.set_input_files("#doc-upload-client", str(report_path))
        page.wait_for_selector("text=Extracted Personal Credit Breakdown Ready to Fill Client File", timeout=10000)
        page.wait_for_selector("text=Chase Freedom Unlimited", timeout=10000)

        page.get_by_role("button", name="Save, Fill File & Run 8-Agent AI").click()
        page.wait_for_selector("text=EQ 647", timeout=10000)
        page.wait_for_selector("text=EX 641", timeout=10000)
        page.wait_for_selector("text=TU 652", timeout=10000)

        page.get_by_role("button", name="Overview").click()
        page.wait_for_selector("text=Personal Credit Health, Revolving Limits & Account Ledger", timeout=10000)
        page.wait_for_selector("text=$5,000", timeout=10000)
        page.wait_for_selector("text=20%", timeout=10000)
        page.wait_for_selector("text=Atlantic Logistics Corp", timeout=10000)
        page.wait_for_selector("text=Chase Freedom Unlimited", timeout=10000)
        page.wait_for_selector("text=Amex Bank", timeout=10000)
        page.wait_for_selector("text=8/8 AI Credit Agents complete", timeout=10000)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()
        urllib.request.urlopen(
            urllib.request.Request(f"{credit_crm_url}/api/clients/{created_id}", method="DELETE"),
            timeout=5.0,
        ).close()


def test_credit_crm_three_separate_reports_and_separated_readiness(
    browser: Browser, credit_crm_url: str, tmp_path
) -> None:
    eq_file = tmp_path / "equifax_direct.txt"
    eq_file.write_text(
        "Equifax Personal Report\nFICO Score 8: 672\nAccount: Sapphire Rewards\nCredit Card | Open | Balance: $500 | Credit Limit: $10,000\n",
        encoding="utf-8",
    )
    ex_file = tmp_path / "experian_direct.txt"
    ex_file.write_text(
        "Experian Personal Report\nYour Score: 664\nAccount: Sapphire Rewards\nCredit Card | Open | Balance: $500 | Credit Limit: $10,000\n",
        encoding="utf-8",
    )
    tu_file = tmp_path / "transunion_direct.txt"
    tu_file.write_text(
        "TransUnion Personal Report\nCredit Score: 681\nAccount: Sapphire Rewards\nCredit Card | Open | Balance: $500 | Credit Limit: $10,000\n",
        encoding="utf-8",
    )

    req = urllib.request.Request(
        f"{credit_crm_url}/api/clients",
        data=json.dumps(
            {
                "firstName": "Elena",
                "lastName": "Vega",
                "email": "",
                "companyName": "Vega Logistics LLC",
                "plan": "A",
            }
        ).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10.0) as resp:
        assert resp.status == 201
        created_id = json.loads(resp.read().decode("utf-8"))["data"]["id"]

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        page.goto(f"{credit_crm_url}/#/client/{created_id}", wait_until="networkidle", timeout=15000)
        page.get_by_role("button", name="Documents & Auto-Fill").click()

        page.set_input_files("#doc-upload-equifax-client", str(eq_file))
        page.wait_for_selector("text=equifax_direct.txt", timeout=10000)
        page.set_input_files("#doc-upload-experian-client", str(ex_file))
        page.wait_for_selector("text=experian_direct.txt", timeout=10000)
        page.set_input_files("#doc-upload-transunion-client", str(tu_file))
        page.wait_for_selector("text=transunion_direct.txt", timeout=10000)

        page.get_by_role("button", name="Save, Fill File & Run 8-Agent AI").click()
        page.wait_for_selector("text=EQ 672", timeout=10000)
        page.wait_for_selector("text=EX 664", timeout=10000)
        page.wait_for_selector("text=TU 681", timeout=10000)

        page.get_by_role("button", name="Funding & Bank Stacking").click()
        page.wait_for_selector("text=Track 1 · Personal Credit Readiness", timeout=10000)
        page.wait_for_selector("text=Track 2 · Business Entity & Banking Readiness", timeout=10000)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        context.close()
        urllib.request.urlopen(
            urllib.request.Request(f"{credit_crm_url}/api/clients/{created_id}", method="DELETE"),
            timeout=5.0,
        ).close()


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
        # productionReady requires durable Postgres persistence. CI smoke runs
        # file-backed (no DATABASE_URL), so it must report not-ready there and
        # ready only when the store is durable.
        assert health["productionReady"] is health["persistence"]["durable"]
        if health["persistence"]["mode"] == "file":
            assert health["persistence"]["error"] is None
            assert "DATABASE_URL" in health["persistence"]["warning"]
        assert not any("COMPANY_EIN" in b or "MONITORING_PROVIDER" in b or "Mailjet" in b or "LetterStream" in b for b in health["blockers"])
        assert health["integrityPassed"] is True
        assert health["monitoringMode"] == "UNCONFIGURED"

    for path in ["/api/clients", "/api/monitoring/status"]:
        try:
            urllib.request.urlopen(f"{auth_credit_crm_url}{path}", timeout=5.0)
            raise AssertionError(f"Expected 401 for unauthenticated GET {path}")
        except urllib.error.HTTPError as err:
            assert err.code == 401

    try:
        urllib.request.urlopen(
            urllib.request.Request(
                f"{auth_credit_crm_url}/api/documents/extract",
                data=json.dumps({"fileName": "test.txt", "rawText": "hello"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            ),
            timeout=5.0,
        )
        raise AssertionError("Expected 401 for unauthenticated POST /api/documents/extract")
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
    gen_status, gen_payload = _post_json_keepalive(
        f"{auth_credit_crm_url}/api/clients/{created_id}/generate-custom-disputes",
        {
            "targetBureaus": ["Experian"],
            "channel": "CERTIFIED_MAIL",
            "roundNumber": 1,
        },
        auth_headers,
        timeout=10.0,
    )
    assert gen_status == 200
    assert gen_payload["success"] is True
    assert len(gen_payload["data"]["letters"]) >= 1

    # Unapproved disputes must be blocked by the human approval gate (403) before dispatch
    unapproved_send_req = urllib.request.Request(
        f"{auth_credit_crm_url}/api/clients/{created_id}/letterstream/send",
        data=json.dumps({"letterId": "ALL"}).encode("utf-8"),
        headers=auth_headers,
        method="POST",
    )
    try:
        urllib.request.urlopen(unapproved_send_req, timeout=5.0)
        raise AssertionError("Expected 403 ADMIN_APPROVAL_REQUIRED before admin approval")
    except urllib.error.HTTPError as err:
        assert err.code == 403
        err.close()

    # Approve all drafts via administrator approval endpoint
    appr_status, appr_payload = _post_json_keepalive(
        f"{auth_credit_crm_url}/api/clients/{created_id}/disputes/approve-all",
        {},
        auth_headers,
        timeout=10.0,
    )
    assert appr_status == 200
    assert appr_payload["success"] is True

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

        # Verify responsive login and password visibility controls + bad password check.
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.locator("#crm-login-email").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        page.get_by_role("button", name="Show password").click()
        assert page.locator("#crm-login-password").get_attribute("type") == "text"
        page.get_by_role("button", name="Hide password").click()
        assert page.locator("#crm-login-password").get_attribute("type") == "password"
        page.set_viewport_size({"width": 1280, "height": 720})

        # Bad password rejected + toggle by ID
        page.fill("#crm-login-email", "smoke-admin@sumthin3lse-test.local")
        page.fill("#crm-login-password", "wrong-password")
        assert page.locator("#crm-login-password").get_attribute("type") == "password"
        page.click("#crm-login-toggle-password")
        assert page.locator("#crm-login-password").get_attribute("type") == "text"
        page.click("#crm-login-toggle-password")
        assert page.locator("#crm-login-password").get_attribute("type") == "password"
        page.get_by_role("button", name="Sign In").click()
        page.wait_for_selector("text=Invalid credentials", timeout=10000)

        # Valid login unlocks dashboard and monitoring/integrity bar (demo button hidden)
        page.fill("#crm-login-password", "smoke-pass-9481-verify")
        page.get_by_role("button", name="Sign In").click()
        page.wait_for_selector("text=Overseer Operations", timeout=10000)
        assert page.get_by_role("button", name="Load Demo Client").count() == 0
        page.wait_for_selector("text=Central Command Center", timeout=10000)
        page.wait_for_selector("text=Disputes awaiting approval", timeout=10000)
        page.wait_for_selector("text=monitoring connected", timeout=10000)
        page.wait_for_selector("text=Client EINs", timeout=10000)
        page.wait_for_selector("text=Integrity: Passed", timeout=10000)

        # Operational queue filters without mutating records.
        page.get_by_role("heading", name="Work queue").wait_for(state="visible")
        page.get_by_role("button", name="Overdue invoices", exact=False).click()
        page.get_by_role("button", name="Clear filters").click()

        # Trigger monitoring sync status update
        page.get_by_role("button", name="Sync Status").click()
        page.wait_for_selector("text=Last sync", timeout=10000)

        # AI & Comms Hub renders cleanly
        page.get_by_role("button", name="AI & Comms Hub").click()
        page.wait_for_selector("text=Workflow Automation & Communications", timeout=10000)

        # Agency Analytics & Security Hub renders cleanly
        page.get_by_role("button", name="Agency Analytics").click()
        page.wait_for_selector("text=Agency Analytics, Workspaces & Security", timeout=10000)

        # Single-click navigation to Engine Config works cleanly
        page.get_by_role("button", name="Engine Config").click()
        page.wait_for_selector("text=Per-Client Services", timeout=10000)

        # Return to Dashboard: production build has no demo seeding UI
        page.get_by_role("button", name="Operations Dashboard").click()
        page.wait_for_selector("text=Overseer Operations", timeout=10000)
        assert page.get_by_role("button", name="Load Demo Client").count() == 0

        # Open real client record, verify TrueBuild AI 8-Agent Orchestrator, Progress Report, AI Copilot & 9-Stage Lifecycle
        page.goto(f"{auth_credit_crm_url}/#/client/{created_id}", wait_until="networkidle", timeout=15000)
        page.wait_for_selector("text=Prod Client", timeout=10000)
        page.get_by_role("button", name="TrueBuild AI Agents").click()
        page.wait_for_selector("text=8-Agent Autonomous Orchestrator", timeout=10000)
        page.get_by_role("button", name="Run TrueBuild AI Scan").click()
        page.wait_for_selector("text=Overseer Agent", timeout=10000)
        page.wait_for_selector("text=Compliance Agent", timeout=10000)
        page.get_by_role("button", name="Run Engine 3.0 Parallel Resolution").click()
        page.wait_for_selector("text=Engine 3.0 Unrestricted Parallel Resolution", timeout=10000)
        page.get_by_role("button", name="Generate Progress Report").click()
        page.wait_for_selector("text=Print / Save Branded PDF", timeout=10000)

        page.get_by_role("button", name="AI Client Copilot").click()
        page.wait_for_selector("text=TrueBuild AI Client Copilot", timeout=10000)
        page.get_by_role("button", name="Which documents are missing?").click()
        page.wait_for_selector("text=Missing Documents", timeout=10000)

        page.get_by_role("button", name="FCRA 5-Step Engine").click()
        page.get_by_role("button", name="Proceed to Step 2: Draft Documented Dispute").click()
        page.get_by_role("button", name="Regenerate 100% Customized Letters").click()
        page.wait_for_selector("text=Documented Consumer-Voice Dispute", timeout=10000)
        page.wait_for_selector("text=9-Stage Dispute Lifecycle", timeout=10000)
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


def test_credit_crm_onboarding_single_entry_and_dl_priority(
    browser: Browser, credit_crm_url: str, tmp_path
) -> None:
    credit_report = tmp_path / "experian_personal_report.txt"
    credit_report.write_text(
        "\n".join(
            [
                "EXPERIAN PERSONAL CREDIT FILE",
                "Consumer Name: Jordan Wrongname",
                "Date of Birth: 1986-01-01",
                "Current Address: 999 Old Legacy Ln, Orlando, FL 32801",
                "FICO Score 8: 695",
                "Account: Chase Freedom Unlimited",
                "Credit Card | Open | Balance: $900 | Credit Limit: $10,000",
            ]
        ),
        encoding="utf-8",
    )
    drivers_license = tmp_path / "florida_driver_license.txt"
    drivers_license.write_text(
        "\n".join(
            [
                "FLORIDA DRIVER LICENSE CLASS E",
                "1 RIVERA",
                "2 JORDAN",
                "3 DOB: 04/12/1988",
                "8 742 HARBOR VIEW AVE",
                "PALM BAY FL 32905",
            ]
        ),
        encoding="utf-8",
    )

    context = browser.new_context()
    page = context.new_page()
    page_errors: list[str] = []
    created_id: str | None = None
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        page.goto(f"{credit_crm_url}/#/new", wait_until="networkidle", timeout=15000)

        # Upload Credit Report + Driver's License together in #/new; form populates automatically with DL priority
        page.set_input_files(
            "#doc-upload-onboarding",
            [str(credit_report), str(drivers_license)],
        )
        page.wait_for_selector("text=directly into the client form below", timeout=15000)
        # Upload receipt remains visible instead of disappearing into "No file chosen"
        page.wait_for_selector("text=Uploaded File Receipts", timeout=10000)

        assert page.get_by_placeholder("John", exact=True).input_value() == "Jordan"
        assert page.get_by_placeholder("Smith", exact=True).input_value() == "Rivera"
        assert page.locator('input[type="date"]').input_value() == "1988-04-12"
        assert page.get_by_placeholder("123 Ocean Palm Drive", exact=True).input_value() == "742 Harbor View Ave"
        assert page.get_by_placeholder("Palm Bay", exact=True).input_value() == "Palm Bay"
        assert page.get_by_placeholder("FL", exact=True).input_value() == "FL"
        assert page.get_by_placeholder("32905", exact=True).input_value() == "32905"

        # Enter email ONCE + optional SSN Last 4 and advance through all onboarding stages
        page.get_by_placeholder("john@domain.com", exact=True).fill("jordan.rivera@example.com")
        page.get_by_placeholder("1234", exact=True).fill("5678")
        page.get_by_role("button", name="Continue Stage").click()
        # Click Mailjet & LetterStream setup drawer buttons cleanly in Stage 02
        page.get_by_role("button", name="Auto-Fill Setup From Client Profile").click()
        page.wait_for_selector("text=Pre-filled setup sheet from profile", timeout=5000)
        page.get_by_role("button", name="Continue Stage").click()
        page.get_by_role("button", name="Continue Stage").click()

        page.wait_for_selector("text=Jordan Rivera · DOB 1988-04-12", timeout=10000)
        page.wait_for_selector("text=jordan.rivera@example.com", timeout=10000)
        page.wait_for_selector("text=$1,250 Total", timeout=10000)
        page.get_by_role("button", name="Commit & Launch File").click()

        page.wait_for_url("**/#/client/*", timeout=15000)
        created_id = page.url.rsplit("/", 1)[-1].split("?")[0]
        page.wait_for_selector("text=Driver's License Verified (Priority Source)", timeout=10000)
        page.wait_for_selector("text=1988-04-12", timeout=10000)
        page.wait_for_selector("text=742 Harbor View Ave", timeout=10000)
        page.wait_for_selector("text=$250 Initial: PENDING", timeout=10000)

        # Verify 3-bureau waiver modal prevents blind advance when <3 bureaus are present, and allows explicit waiver
        page.get_by_role("button", name="Advance to Docs Verified").click()
        page.wait_for_selector("text=All 3 Bureau Reports Required Before Docs Verified", timeout=10000)
        page.get_by_placeholder("e.g. Client requested TransUnion-only round 1").fill("Smoke test single-bureau waiver")
        page.get_by_role("button", name="Confirm Partial Waiver & Advance").click()
        page.wait_for_selector("text=Advance to Submitted", timeout=10000)
        assert not page_errors, f"Uncaught page errors: {page_errors}"
    finally:
        if created_id:
            try:
                urllib.request.urlopen(
                    urllib.request.Request(f"{credit_crm_url}/api/clients/{created_id}", method="DELETE"),
                    timeout=5.0,
                ).close()
            except Exception:
                pass
        context.close()
