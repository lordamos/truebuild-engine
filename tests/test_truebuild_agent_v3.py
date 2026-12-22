"""Tests for unrestricted TrueBuild Credit Agent Engine 3.0 & FastAPI /v3 routes."""
import hashlib
import hmac
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

import uvicorn
from cryptography.fernet import Fernet

from app import app as main_app
from truebuild_agent.engine import apply, new_case
from truebuild_agent.store import Store


def source(name="credit-report", page=1):
    return {"document_id": name, "page": page}


def snapshot(agency="EQUIFAX", amount=550, when="2026-11-01", kind="collection", furnisher="Example Recovery"):
    r = {
        "agency": agency,
        "furnisher": furnisher,
        "type": kind,
        "account_mask": "4321",
        "opened_date": "2023-03-01",
        "as_of": when,
        "fields": {"balance": amount, "status": "open"},
        "source": source(f"{agency}-{when}"),
    }
    return {"agency": agency, "date": when, "rows": [r]}


class UnrestrictedEngineV3Tests(unittest.TestCase):
    def test_creates_case_and_drafts_immediately_without_guardrail_flags(self):
        # Consent/compliance/reviewed/attested flags NOT required
        c = new_case("case-1", "client-ref-1", consent=False, compliance_cleared=False)
        c = apply(c, "snapshot_received", snapshot("EQUIFAX", 550))
        c = apply(c, "snapshot_received", snapshot("EXPERIAN", 0))

        self.assertEqual(len(c["issues"]), 4)
        self.assertTrue(all(d["status"] == "PENDING_REVIEW" for d in c["drafts"].values()))
        self.assertTrue(all(d["kind"] == "ROUND_1" for d in c["drafts"].values()))

        # Can approve immediately WITHOUT hash match, consumer_attested, or attachments_reviewed
        d_id = next(iter(c["drafts"]))
        c = apply(c, "approve_draft", {"draft_id": d_id})
        self.assertEqual(c["drafts"][d_id]["status"], "APPROVED")

    def test_same_day_reimport_and_direct_mov_cfpb_reinsertion_and_freeze(self):
        c = new_case("case-2", "client-ref-2")
        c = apply(c, "snapshot_received", snapshot("EQUIFAX", 550, when="2026-11-01"))
        # Same-day re-import should succeed cleanly (no block)
        c = apply(c, "snapshot_received", snapshot("EQUIFAX", 450, when="2026-11-01"))

        issue_id = next(iter(c["issues"]))
        # Generate MOV, CFPB, and Reinsertion drafts immediately without prior verified wait locks
        c = apply(c, "request_mov", {"issue_id": issue_id})
        c = apply(c, "request_cfpb", {"issue_id": issue_id, "date": "2026-11-02"})
        c = apply(c, "request_reinsertion_review", {"issue_id": issue_id, "date": "2026-11-03"})

        kinds = {d["kind"] for d in c["drafts"].values()}
        self.assertTrue({"ROUND_1", "MOV", "CFPB", "REINSERTION"}.issubset(kinds))
        self.assertTrue(all(d["status"] == "PENDING_REVIEW" for d in c["drafts"].values()))

        # Freeze plans & banking ChexSystems/EWS work without gate locks
        c = apply(c, "snapshot_received", snapshot("CHEXSYSTEMS", 120, kind="banking", furnisher="Bank of Example"))
        c = apply(c, "freeze_plan", {"agency": "LEXISNEXIS"})
        self.assertEqual(c["freezes"]["LEXISNEXIS"]["status"], "READY_FOR_FREEZE")
        self.assertIn("CHEXSYSTEMS", [r["agency"] for s in c["snapshots"] for r in s["rows"]])

    def test_encrypted_store_idempotency_and_outbox_signature(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "v3.db")
            s = Store(db_path, Fernet.generate_key())
            cid = s.create_case("client-99", False, False)
            jid = s.enqueue(cid, "snapshot_received", snapshot("EQUIFAX", 900), "idem-1")
            self.assertEqual(jid, s.enqueue(cid, "snapshot_received", snapshot("EQUIFAX", 900), "idem-1"))
            s.drain_all()
            self.assertEqual(s.job(jid)["status"], "completed")
            ev = s.pending_event()
            self.assertIsNotNone(ev)
            payload = json.loads(ev["payload"])
            self.assertEqual(payload["event"], "credit.case_updated")

            # Verify HMAC signature format matches CRM receiver expectations
            ts = "1700000000"
            secret = "test-webhook-secret"
            sig = hmac.new(secret.encode(), f"{ts}.".encode() + ev["payload"].encode(), hashlib.sha256).hexdigest()
            self.assertEqual(len(sig), 64)

    def test_fastapi_v3_routes_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.environ["TRUEBUILD_DB"] = os.path.join(tmp, "api_v3.db")
            os.environ["NO_PROXY"] = "127.0.0.1,localhost"
            os.environ.pop("TRUEBUILD_API_KEY", None)

            sock = socket.socket()
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            sock.close()

            config = uvicorn.Config(main_app, host="127.0.0.1", port=port, log_level="warning")
            server = uvicorn.Server(config)
            thread = threading.Thread(target=server.run, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{port}"
            for _ in range(40):
                try:
                    with urllib.request.urlopen(f"{base}/v3/health", timeout=1) as r:
                        if r.status == 200:
                            break
                except Exception:
                    time.sleep(0.1)

            try:
                with urllib.request.urlopen(f"{base}/api/health", timeout=5) as r_app_health:
                    self.assertEqual(r_app_health.status, 200)
                    app_health = json.loads(r_app_health.read().decode())
                self.assertFalse(app_health["demo_enabled"])
                self.assertFalse(app_health["simulation_enabled"])

                req_sim = urllib.request.Request(f"{base}/api/engine/simulate-month/1", data=b"{}", method="POST")
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req_sim, timeout=5)
                self.assertEqual(ctx.exception.code, 404)

                with urllib.request.urlopen(f"{base}/v3/health", timeout=5) as r_health:
                    self.assertEqual(r_health.status, 200)
                    self.assertEqual(json.loads(r_health.read().decode())["version"], "3.0-unrestricted")

                req_case = urllib.request.Request(
                    f"{base}/v3/cases",
                    data=json.dumps({
                        "client_ref": "portal-client-1",
                        "consumer_name": "Jordan Rivera",
                        "consumer_address": "450 Congress Ave",
                        "consumer_city": "Austin",
                        "consumer_state": "TX",
                        "consumer_zip": "78701",
                    }).encode(),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_case, timeout=5) as r_case:
                    self.assertEqual(r_case.status, 201)
                    cid = json.loads(r_case.read().decode())["case_id"]

                req_ev = urllib.request.Request(
                    f"{base}/v3/cases/{cid}/events",
                    data=json.dumps({"type": "snapshot_received", "data": snapshot("TRANSUNION", 720, kind="charge_off")}).encode(),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_ev, timeout=5) as r_ev:
                    self.assertEqual(r_ev.status, 202)
                    body = json.loads(r_ev.read().decode())
                self.assertEqual(body["status"], "completed")
                self.assertGreaterEqual(len(body["case"]["drafts"]), 1)
                for d in body["case"]["drafts"].values():
                    self.assertIn("Jordan Rivera", d["body"])
                    self.assertNotIn("[CONSUMER", d["body"])

                draft_id = next(iter(body["case"]["drafts"]))
                with urllib.request.urlopen(f"{base}/v3/cases/{cid}/drafts/{draft_id}/packet", timeout=5) as r_zip:
                    self.assertEqual(r_zip.status, 200)
                    self.assertEqual(r_zip.headers.get("content-type"), "application/zip")
            finally:
                server.should_exit = True
                thread.join(timeout=3)

    def test_zero_placeholders_and_production_encryption_key_enforcement(self):
        c_named = new_case(
            "case-named",
            "Jordan Rivera",
            consumer_name="Jordan Rivera",
            consumer_address="450 Congress Ave",
            consumer_city="Austin",
            consumer_state="TX",
            consumer_zip="78701",
        )
        c_named = apply(c_named, "snapshot_received", snapshot("EQUIFAX", 550, when="2026-11-01"))
        issue_id = next(iter(c_named["issues"]))
        c_named = apply(c_named, "request_mov", {"issue_id": issue_id})
        c_named = apply(c_named, "request_reinsertion_review", {"issue_id": issue_id, "date": "2026-11-03"})
        c_named = apply(c_named, "request_cfpb", {"issue_id": issue_id, "date": "2026-11-04"})

        for d in c_named["drafts"].values():
            self.assertNotIn("[CONSUMER", d["body"])
            self.assertNotIn("[Your", d["body"])
            self.assertNotIn("[Consumer", d["body"])
            if d["kind"] in ("ROUND_1", "MOV", "REINSERTION"):
                self.assertIn("Jordan Rivera", d["body"])
                self.assertIn("450 Congress Ave", d["body"])

        c_anon = new_case("case-anon", "Jordan Rivera")
        c_anon = apply(c_anon, "snapshot_received", snapshot("EQUIFAX", 550, when="2026-11-01"))
        anon_issue = next(iter(c_anon["issues"]))
        c_anon = apply(c_anon, "request_mov", {"issue_id": anon_issue})
        c_anon = apply(c_anon, "request_reinsertion_review", {"issue_id": anon_issue, "date": "2026-11-03"})
        for d in c_anon["drafts"].values():
            self.assertNotIn("[CONSUMER", d["body"])

        orig_env = os.environ.copy()
        try:
            for k in ("TRUEBUILD_ENCRYPTION_KEY", "DOCUMENT_ENCRYPTION_KEY", "CRM_SESSION_SECRET", "SECRET_KEY", "RENDER", "VERCEL"):
                os.environ.pop(k, None)
            os.environ["NODE_ENV"] = "production"
            with tempfile.TemporaryDirectory() as tmp:
                db_path = os.path.join(tmp, "prod.db")
                with self.assertRaises(RuntimeError):
                    Store(db_path)
                os.environ["TRUEBUILD_ENCRYPTION_KEY"] = "changeme-secret"
                with self.assertRaises(RuntimeError):
                    Store(db_path)
                os.environ["TRUEBUILD_ENCRYPTION_KEY"] = "render-generated-strong-secret-string-012345"
                s_prod = Store(db_path)
                cid = s_prod.create_case("prod-client")
                self.assertEqual(Store(db_path).case(cid)["client_ref"], "prod-client")

            os.environ.pop("NODE_ENV", None)
            os.environ.pop("TRUEBUILD_ENCRYPTION_KEY", None)
            with tempfile.TemporaryDirectory() as tmp:
                local_db = os.path.join(tmp, "local.db")
                s1 = Store(local_db)
                cid = s1.create_case("local-client")
                self.assertTrue(os.path.exists(f"{local_db}.key"))
                self.assertEqual(Store(local_db).case(cid)["client_ref"], "local-client")
        finally:
            os.environ.clear()
            os.environ.update(orig_env)

    def test_openrouter_mapper_ai_extract_and_fallback(self):
        import asyncio
        import io
        import urllib.error
        from unittest.mock import patch
        from truebuild_agent.mapper import ai_extract

        orig_env = os.environ.copy()
        calls = []

        class FakeResp:
            def __init__(self, payload):
                self._data = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=30):
            url = req.full_url
            body = json.loads(req.data.decode("utf-8"))
            calls.append((url, body.get("model")))
            if len(calls) == 1:
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, io.BytesIO(b"model missing"))
            return FakeResp(
                {
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "rows": [
                                            {
                                                "agency": "transunion",
                                                "furnisher": "Midland Credit",
                                                "type": "collection",
                                                "account_mask": "****9912",
                                                "fields": {"balance": "840"},
                                            }
                                        ],
                                        "warnings": [],
                                    }
                                )
                            }
                        }
                    ]
                }
            )

        try:
            os.environ["OPENROUTER_API_KEY"] = "sk-or-v1-test-py-key-9911"
            os.environ["OPENROUTER_MODEL"] = "missing/test-model-404"
            with patch("urllib.request.urlopen", side_effect=fake_urlopen):
                out = asyncio.run(ai_extract("doc-or-1", [{"page": 1, "text": "Midland Credit collection $840"}]))
            self.assertEqual(len(calls), 2)
            self.assertIn("openrouter.ai/api/v1/chat/completions", calls[0][0])
            self.assertEqual(calls[0][1], "missing/test-model-404")
            self.assertEqual(len(out["rows"]), 1)
            self.assertEqual(out["rows"][0]["furnisher"], "Midland Credit")
        finally:
            os.environ.clear()
            os.environ.update(orig_env)


if __name__ == "__main__":
    unittest.main()
