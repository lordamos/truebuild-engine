"""Dedicated worker: daily reminders, workflow processing, retryable CRM notifications."""
import asyncio
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

from .store import Store

try:
    import httpx  # type: ignore
except ImportError:
    httpx = None


def send_outbox(store: Store):
    url = (os.getenv("CRM_WEBHOOK_URL") or "").strip()
    secret = (os.getenv("WEBHOOK_SIGNING_SECRET") or "").strip()
    if not url or not secret:
        return None
    r = store.pending_event()
    if not r:
        return None
    timestamp = str(int(time.time()))
    raw = r["payload"].encode("utf-8")
    sig = hmac.new(secret.encode("utf-8"), timestamp.encode("utf-8") + b"." + raw, hashlib.sha256).hexdigest()
    headers = {
        "Content-Type": "application/json",
        "X-TrueBuild-Timestamp": timestamp,
        "X-TrueBuild-Signature": sig,
        "X-TrueBuild-Event-ID": r["id"],
        "X-TrueBuild-Delivery": r["id"],
    }
    ok = False
    if httpx is not None:
        try:
            res = httpx.post(url, content=raw, headers=headers, timeout=15, follow_redirects=False)
            ok = 200 <= res.status_code < 300
        except Exception:
            ok = False
    else:
        try:
            req = urllib.request.Request(url, data=raw, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=15) as resp:
                ok = 200 <= resp.status < 300
        except (urllib.error.URLError, ValueError):
            ok = False
    store.finish_event(r["id"], ok, r["attempts"])
    return r["id"]


def main():
    store = Store()
    last = None
    while True:
        today = datetime.now(ZoneInfo(os.getenv("TRUEBUILD_TIMEZONE", "America/New_York"))).date().isoformat()
        if today != last:
            store.enqueue_daily_ticks(today)
            last = today
        work = store.run_one()
        send_outbox(store)
        if not work:
            time.sleep(1)


if __name__ == "__main__":
    main()


async def run_credit_agent_job(ctx=None):
    """Drain queued jobs for ARQ / FastAPI background invocation."""
    return await asyncio.to_thread(Store().drain_all)
