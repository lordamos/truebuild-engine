"""Playwright E2E tests for Client Portal /client-login routing, 3-slot uploads (Credit Report, License, Company), and staff isolation."""

from __future__ import annotations

import base64
from playwright.sync_api import Browser

# 1x1 valid PNG pixel so license image preview & upload validation pass deterministically
TINY_PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def test_credit_crm_self_service_client_portal(
    browser: Browser, portal_credit_crm_url: str, tmp_path
) -> None:
    report_doc = tmp_path / "tri-bureau-report.txt"
    report_doc.write_text(
        "\n".join(
            [
                "TRI-BUREAU CREDIT MONITORING REPORT",
                "Experian Score: 642 | Equifax Score: 635 | TransUnion Score: 648",
                "Account: Midland Credit Management Balance $1,450 Collection Past Due",
            ]
        ),
        encoding="utf-8",
    )

    license_img = tmp_path / "IMG_license_front.png"
    license_img.write_bytes(TINY_PNG_BYTES)

    utility_bill = tmp_path / "fpl-utility-address.txt"
    utility_bill.write_text("Residential Service Address: 500 Brickell Ave, Miami, FL 33131", encoding="utf-8")

    company_doc = tmp_path / "cp575-company-ein.txt"
    company_doc.write_text(
        "\n".join(
            [
                "DEPARTMENT OF THE TREASURY - INTERNAL REVENUE SERVICE CP-575",
                "Entity Name: REYES CAPITAL CONSULTING LLC",
                "EIN: 84-3910482",
                "Street: 500 Brickell Ave, Miami, FL 33131",
                "Phone: (305) 555-0192",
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
        # 1. Direct /client-login pathname opens Client Portal sign-in/sign-up with dynamic client hero
        page.goto(f"{portal_credit_crm_url}/client-login", wait_until="domcontentloaded", timeout=20000)
        page.get_by_text("Your credit file.").wait_for(state="visible", timeout=10000)
        page.locator("#client-tab-register").wait_for(state="visible", timeout=10000)
        page.locator("#client-tab-register").click()

        # Register as personal-credit-only first (company left optional/blank, Plan A)
        page.locator("#client-reg-first").fill("Elena")
        page.locator("#client-reg-last").fill("Reyes")
        page.locator("#client-reg-plan").select_option("A")
        page.locator("#client-portal-email").fill("elena.reyes.smoke@example.com")
        page.locator("#client-portal-password").fill("ClientSmoke!2026")
        page.get_by_text("Strong password").wait_for(state="visible", timeout=5000)
        page.locator("#client-portal-submit").click()

        # 2. Verify Readiness bar and Guided 3-Area Upload Center
        page.get_by_text("File Intake Readiness").wait_for(state="visible", timeout=15000)
        page.locator("#portal-upload-credit-report").wait_for(state="attached", timeout=15000)
        page.locator("#portal-upload-license").wait_for(state="attached")
        company_toggle = page.locator("#portal-has-company-toggle")
        company_toggle.wait_for(state="visible")
        assert not company_toggle.is_checked(), "Personal Plan A client should default Company Info to optional"

        # 3. Enforce strict isolation from browser session: client MUST NOT access staff CRM API
        staff_status = page.evaluate("async () => (await fetch('/api/clients')).status")
        assert staff_status == 401, f"Client session accessed /api/clients with HTTP {staff_status}"

        # 4. Upload Tri-Bureau Credit Report via Slot 1 & trigger Instant AI Credit Audit button right on Card 1
        page.locator("#portal-upload-credit-report").set_input_files(str(report_doc))
        page.get_by_text("Credit Report uploaded & encrypted").wait_for(state="visible", timeout=15000)
        audit_btn = page.locator("#portal-run-ai-audit")
        audit_btn.wait_for(state="visible", timeout=10000)
        audit_btn.click()
        page.get_by_text("Credit report ingested and analyzed").wait_for(state="visible", timeout=15000)

        # 5. Upload Driver's License photo via Slot 2 + test temporary proof upload & vault deletion
        page.locator("#portal-upload-license").set_input_files(str(license_img))
        page.get_by_text("Driver's License / ID uploaded & encrypted").wait_for(state="visible", timeout=15000)

        page.locator("#portal-upload-address-proof").set_input_files(str(utility_bill))
        page.get_by_text("Address Verification Document uploaded & encrypted").wait_for(state="visible", timeout=15000)
        page.locator("#portal-document-vault").wait_for(state="visible", timeout=10000)
        # Remove temporary utility bill using self-service vault Remove button
        utility_row = page.locator('#portal-document-vault [data-doc-name="fpl-utility-address.txt"]')
        utility_row.get_by_role("button", name="Remove").click()
        page.get_by_text('Removed "fpl-utility-address.txt" from your vault.').wait_for(state="visible", timeout=10000)

        # 6. Enable Company Info ("if applicable") -> fill inline info (Name + State + EIN) & upload CP-575 EIN doc
        company_toggle.check()
        page.locator("#portal-quick-company").fill("Reyes Capital Consulting LLC")
        page.locator("#portal-quick-state").fill("FL")
        page.locator("#portal-quick-ein").fill("84-3910482")
        page.locator("#portal-quick-save-company").click()
        page.get_by_text("Profile, company entity & EIN saved cleanly.").wait_for(state="visible", timeout=15000)

        page.locator("#portal-upload-company-doc").set_input_files(str(company_doc))
        page.get_by_text("Company Document uploaded & encrypted").wait_for(state="visible", timeout=15000)

        # 7. Confirm My Profile & EIN displays masked EIN & company
        page.get_by_role("button", name="My Profile & EIN").click()
        page.get_by_text("**-***0482").first.wait_for(state="visible", timeout=10000)

        # 8. Build Business Credit in Credit Builder (Net-30) -> Add Tradeline + Record Early Pay
        page.get_by_role("button", name="Credit Builder (Net-30)").click()
        add_tl_btn = page.get_by_role("button", name="Add Tradeline").first
        add_tl_btn.wait_for(state="visible", timeout=10000)
        add_tl_btn.click()

        early_pay_btn = page.get_by_role("button", name="Record Early Pay (-15d)").first
        early_pay_btn.wait_for(state="visible", timeout=10000)
        early_pay_btn.click()
        page.get_by_text("90", exact=True).first.wait_for(state="visible", timeout=10000)

        # 9. Sign out cleanly
        page.get_by_role("button", name="Sign Out").click()
        page.locator("#client-portal-email").wait_for(state="visible", timeout=10000)

        assert not errors, f"Browser console/page errors: {errors}"
    finally:
        context.close()
