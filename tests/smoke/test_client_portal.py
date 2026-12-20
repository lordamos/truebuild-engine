"""Playwright E2E tests for Self-Service Client Portal sign-up, upload auto-fill, Net-30 builder, and staff isolation."""

from __future__ import annotations

from playwright.sync_api import Browser


def test_credit_crm_self_service_client_portal(
    browser: Browser, portal_credit_crm_url: str, tmp_path
) -> None:
    sample_doc = tmp_path / "cp575-credit-intake.txt"
    sample_doc.write_text(
        "\n".join(
            [
                "DEPARTMENT OF THE TREASURY - INTERNAL REVENUE SERVICE CP-575",
                "Entity Name: REYES CAPITAL CONSULTING LLC",
                "EIN: 84-3910482",
                "Street: 500 Brickell Ave, Miami, FL 33131",
                "Phone: (305) 555-0192",
                "Experian Score: 642 | Equifax Score: 635 | TransUnion Score: 648",
            ]
        ),
        encoding="utf-8",
    )

    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on(
        "console",
        lambda msg: errors.append(msg.text)
        if msg.type == "error" and "401" not in msg.text
        else None,
    )

    try:
        # 1. Open production-mode login screen & switch to Client Portal -> New Client Sign Up
        page.goto(f"{portal_credit_crm_url}/", wait_until="domcontentloaded", timeout=20000)
        page.locator("#tab-staff-login").wait_for(state="visible", timeout=10000)
        page.locator("#tab-client-portal").click()
        page.locator("#client-tab-register").click()

        page.locator("#client-reg-first").fill("Elena")
        page.locator("#client-reg-last").fill("Reyes")
        page.locator("#client-reg-company").fill("Reyes Capital Consulting LLC")
        page.locator("#client-portal-email").fill("elena.reyes.smoke@example.com")
        page.locator("#client-portal-password").fill("ClientSmoke!2026")
        page.locator("#client-portal-submit").click()

        # 2. Verify landing inside authenticated Self-Service Client Portal
        page.get_by_role("button", name="Upload Docs & Auto-Fill").wait_for(
            state="visible", timeout=15000
        )
        page.get_by_role("button", name="My Profile & EIN").wait_for(state="visible")
        page.get_by_role("button", name="Credit Builder (Net-30)").wait_for(state="visible")

        # 3. Enforce strict isolation from browser session: client MUST NOT access staff CRM API
        staff_status = page.evaluate(
            "async () => (await fetch('/api/clients')).status"
        )
        assert staff_status == 401, f"Client session accessed /api/clients with HTTP {staff_status}"

        # 4. Upload CP-575 / Credit Info doc and auto-fill profile + EIN + scores
        page.get_by_role("button", name="Upload Docs & Auto-Fill").click()
        page.locator('input[type="file"]').set_input_files(str(sample_doc))
        apply_btn = page.get_by_role("button", name="Save & Auto-Fill Selected Areas")
        apply_btn.wait_for(state="visible", timeout=15000)
        apply_btn.click()
        page.get_by_text("Saved & auto-filled").wait_for(state="visible", timeout=15000)

        # 5. Check My Profile & EIN reflects auto-filled masked EIN & company
        page.get_by_role("button", name="My Profile & EIN").click()
        page.get_by_text("**-***0482").first.wait_for(state="visible", timeout=10000)

        # 6. Build Business Credit in Credit Builder (Net-30) -> Add Tradeline + log early payment (-15d)
        page.get_by_role("button", name="Credit Builder (Net-30)").click()
        add_tl_btn = page.get_by_role("button", name="Add Tradeline").first
        add_tl_btn.wait_for(state="visible", timeout=10000)
        add_tl_btn.click()

        early_pay_btn = page.get_by_role("button", name="Record Early Pay (-15d)").first
        early_pay_btn.wait_for(state="visible", timeout=10000)
        early_pay_btn.click()
        page.get_by_text("90", exact=True).first.wait_for(state="visible", timeout=10000)

        # 7. Sign out of Client Portal -> returns to login gate cleanly
        page.get_by_role("button", name="Sign Out").click()
        page.locator("#client-portal-email").wait_for(state="visible", timeout=10000)

        assert not errors, f"Browser console/page errors: {errors}"
    finally:
        context.close()
