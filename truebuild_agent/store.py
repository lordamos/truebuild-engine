"""Encrypted local persistence, durable event queue, and metadata-only webhook outbox."""
import base64
import hashlib
import json
import os
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

from cryptography.fernet import Fernet

from .engine import RuleError, apply, digest, new_case


def _is_production_runtime() -> bool:
    return (
        os.environ.get("NODE_ENV", "").strip().lower() == "production"
        or bool(os.environ.get("RENDER", "").strip())
        or bool(os.environ.get("VERCEL", "").strip())
    )


def _derive_or_validate_fernet_key(raw_key: bytes | str) -> bytes:
    raw_bytes = raw_key.encode("utf-8") if isinstance(raw_key, str) else bytes(raw_key)
    try:
        Fernet(raw_bytes)
        return raw_bytes
    except Exception:
        return base64.urlsafe_b64encode(hashlib.sha256(raw_bytes).digest())


def _resolve_fernet_key(explicit_key=None, db_path: str | None = None) -> bytes:
    raw = explicit_key
    if not raw:
        for env_name in ("TRUEBUILD_ENCRYPTION_KEY", "DOCUMENT_ENCRYPTION_KEY", "CRM_SESSION_SECRET", "SECRET_KEY"):
            candidate = os.environ.get(env_name, "").strip()
            if candidate:
                raw = candidate
                break

    if raw:
        if isinstance(raw, str):
            norm = raw.strip().lower()
            if any(p in norm for p in ("placeholder", "changeme", "change-in-prod", "change_me", "your_", "your-", "replace_me", "dummy", "local-engine-key")):
                raise RuntimeError("Invalid placeholder encryption key configured; set a real cryptographic secret.")
        return _derive_or_validate_fernet_key(raw)

    if _is_production_runtime():
        raise RuntimeError(
            "Production encryption key missing: configure TRUEBUILD_ENCRYPTION_KEY, "
            "DOCUMENT_ENCRYPTION_KEY, or CRM_SESSION_SECRET."
        )

    if db_path and str(db_path) != ":memory:":
        key_file = Path(f"{db_path}.key")
        if key_file.exists():
            stored = key_file.read_bytes().strip()
            if stored:
                return _derive_or_validate_fernet_key(stored)
        generated = Fernet.generate_key()
        key_file.parent.mkdir(parents=True, exist_ok=True)
        key_file.write_bytes(generated)
        try:
            os.chmod(key_file, 0o600)
        except OSError:
            pass
        return generated

    return Fernet.generate_key()


class Store:
    def __init__(self, path=None, key=None):
        self.path = path or os.environ.get("TRUEBUILD_DB", "./data/truebuild_v3.db")
        self.cipher = Fernet(_resolve_fernet_key(key, self.path))
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with self.db() as con:
            con.executescript(
                """
              CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY, payload BLOB NOT NULL, revision INTEGER NOT NULL);
              CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, case_id TEXT NOT NULL, ikey TEXT NOT NULL,
                request_hash TEXT NOT NULL, kind TEXT NOT NULL, payload BLOB NOT NULL, status TEXT NOT NULL,
                error TEXT, created REAL NOT NULL, UNIQUE(case_id,ikey));
              CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, job_id TEXT UNIQUE NOT NULL, payload TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0, next_attempt REAL NOT NULL, delivered INTEGER NOT NULL DEFAULT 0);
            """
            )
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    @contextmanager
    def db(self):
        con = sqlite3.connect(self.path, timeout=30)
        con.row_factory = sqlite3.Row
        try:
            yield con
            con.commit()
        except Exception:
            con.rollback()
            raise
        finally:
            con.close()

    def seal(self, v):
        return self.cipher.encrypt(json.dumps(v, ensure_ascii=False).encode())

    def open(self, v):
        return json.loads(self.cipher.decrypt(v))

    def create_case(
        self,
        client_ref,
        consent=True,
        compliance_cleared=True,
        case_id=None,
        consumer_name=None,
        consumer_address=None,
        consumer_city=None,
        consumer_state=None,
        consumer_zip=None,
    ):
        cid = case_id or str(uuid.uuid4())
        c = new_case(
            cid,
            client_ref,
            consent,
            compliance_cleared,
            consumer_name=consumer_name,
            consumer_address=consumer_address,
            consumer_city=consumer_city,
            consumer_state=consumer_state,
            consumer_zip=consumer_zip,
        )
        with self.db() as conn:
            conn.execute("INSERT INTO cases VALUES (?,?,0)", (cid, self.seal(c)))
        return cid

    def case(self, cid):
        with self.db() as conn:
            row = conn.execute("SELECT * FROM cases WHERE id=?", (cid,)).fetchone()
        if not row:
            raise RuleError("Case not found.")
        return {"revision": row["revision"], **self.open(row["payload"])}

    def enqueue(self, cid, kind, data, ikey):
        if not isinstance(ikey, str) or not 1 <= len(ikey) <= 120:
            raise RuleError("Valid Idempotency-Key required.")
        rh = digest([kind, data])
        with self.db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if not conn.execute("SELECT 1 FROM cases WHERE id=?", (cid,)).fetchone():
                raise RuleError("Case not found.")
            old = conn.execute("SELECT * FROM jobs WHERE case_id=? AND ikey=?", (cid, ikey)).fetchone()
            if old:
                if old["request_hash"] != rh:
                    raise RuleError("Idempotency key reused with a different request.")
                return old["id"]
            jid = str(uuid.uuid4())
            conn.execute(
                "INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?,?)",
                (jid, cid, ikey, rh, kind, self.seal(data), "queued", None, time.time()),
            )
            return jid

    def job(self, jid):
        with self.db() as conn:
            r = conn.execute("SELECT id,case_id,kind,status,error FROM jobs WHERE id=?", (jid,)).fetchone()
            if not r:
                raise RuleError("Job not found.")
            return dict(r)

    def run_one(self):
        """Atomic claim, case update, and outbox insert."""
        with self.db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            j = conn.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY created,id LIMIT 1").fetchone()
            if not j:
                return None
            row = conn.execute("SELECT * FROM cases WHERE id=?", (j["case_id"],)).fetchone()
            try:
                updated = apply(self.open(row["payload"]), j["kind"], self.open(j["payload"]))
            except RuleError as e:
                conn.execute("UPDATE jobs SET status='blocked',error=? WHERE id=?", (str(e), j["id"]))
                return j["id"]
            except Exception as e:
                conn.execute("UPDATE jobs SET status='failed',error=? WHERE id=?", (str(e)[:400], j["id"]))
                return j["id"]
            rev = row["revision"] + 1
            conn.execute("UPDATE cases SET payload=?,revision=? WHERE id=?", (self.seal(updated), rev, j["case_id"]))
            conn.execute("UPDATE jobs SET status='completed' WHERE id=?", (j["id"],))
            event_id = str(uuid.uuid4())
            event = {
                "event_id": event_id,
                "event": "credit.case_updated",
                "job_id": j["id"],
                "case_id": j["case_id"],
                "revision": rev,
                "stage": j["kind"],
                "counts": {
                    "issues": len(updated["issues"]),
                    "drafts": len(updated["drafts"]),
                    "tasks": len(updated["tasks"]),
                },
            }
            conn.execute(
                "INSERT INTO outbox(id,job_id,payload,next_attempt) VALUES (?,?,?,?)",
                (event_id, j["id"], json.dumps(event, separators=(",", ":"), sort_keys=True), time.time()),
            )
            return j["id"]

    def drain_all(self):
        processed = []
        while True:
            jid = self.run_one()
            if not jid:
                break
            processed.append(jid)
        return processed

    def enqueue_daily_ticks(self, today):
        with self.db() as conn:
            ids = [r[0] for r in conn.execute("SELECT id FROM cases")]
        for cid in ids:
            self.enqueue(cid, "tick", {"date": today}, "daily-tick:" + today)

    def pending_event(self):
        with self.db() as conn:
            r = conn.execute(
                "SELECT * FROM outbox WHERE delivered=0 AND next_attempt<=? ORDER BY next_attempt LIMIT 1",
                (time.time(),),
            ).fetchone()
            return dict(r) if r else None

    def finish_event(self, event_id, success, attempts):
        with self.db() as conn:
            if success:
                conn.execute("UPDATE outbox SET delivered=1 WHERE id=?", (event_id,))
            else:
                conn.execute(
                    "UPDATE outbox SET attempts=?,next_attempt=? WHERE id=?",
                    (attempts + 1, time.time() + min(3600, 10 * (2 ** min(attempts, 8))), event_id),
                )
