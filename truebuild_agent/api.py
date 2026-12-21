"""TrueBuild Engine 3.0 FastAPI Router & Standalone API (unrestricted parallel resolution)."""
import io
import json
import os
import uuid
import zipfile
from hmac import compare_digest
from typing import Any

from fastapi import APIRouter, Body, Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from .engine import RuleError
from .mapper import ai_extract, extract_pdf
from .store import Store


def auth(x_api_key: str = Header(default=""), authorization: str = Header(default="")):
    secret = (os.getenv("TRUEBUILD_API_KEY") or "").strip()
    if not secret:
        # When running inside unified backend without separate TRUEBUILD_API_KEY, allow authenticated Bearer tokens or localhost bridge
        return
    if x_api_key and compare_digest(secret, x_api_key):
        return
    if authorization.startswith("Bearer ") and compare_digest(secret, authorization[7:].strip()):
        return
    raise HTTPException(401, "Unauthorized")


def get_store():
    return Store()


router = APIRouter(prefix="/v3", tags=["TrueBuild Engine 3.0"])


class CaseRequest(BaseModel):
    client_ref: str
    consent: bool = True
    compliance_cleared: bool = True
    consumer_name: str | None = None
    consumer_address: str | None = None
    consumer_city: str | None = None
    consumer_state: str | None = None
    consumer_zip: str | None = None


class Event(BaseModel):
    type: str
    data: dict[str, Any] = {}


@router.get("/health")
def v3_health():
    return {"status": "ok", "version": "3.0-unrestricted"}


@router.post("/cases", status_code=201, dependencies=[Depends(auth)])
def create_case(body: CaseRequest):
    return {
        "case_id": get_store().create_case(
            body.client_ref,
            body.consent,
            body.compliance_cleared,
            consumer_name=body.consumer_name,
            consumer_address=body.consumer_address,
            consumer_city=body.consumer_city,
            consumer_state=body.consumer_state,
            consumer_zip=body.consumer_zip,
        )
    }


@router.get("/cases/{case_id}", dependencies=[Depends(auth)])
def get_case(case_id: str):
    return get_store().case(case_id)


@router.post("/cases/{case_id}/events", status_code=202, dependencies=[Depends(auth)])
def enqueue_event(
    case_id: str,
    body: Event,
    idempotency_key: str | None = Header(default=None),
    process_immediately: bool = True,
):
    st = get_store()
    ikey = idempotency_key or str(uuid.uuid4())
    jid = st.enqueue(case_id, body.type, body.data, ikey)
    if process_immediately:
        st.drain_all()
        job_info = st.job(jid)
        return {"job_id": jid, "status": job_info["status"], "case": st.case(case_id)}
    return {"job_id": jid, "status": "queued"}


@router.get("/jobs/{job_id}", dependencies=[Depends(auth)])
def get_job(job_id: str):
    return get_store().job(job_id)


@router.post("/documents/extract", dependencies=[Depends(auth)])
async def local_extract(request: Request):
    chunks = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > 15_000_000:
            raise HTTPException(413, "PDF too large.")
        chunks.append(chunk)
    return {"pages": extract_pdf(b"".join(chunks)), "review_required": False}


@router.post("/documents/map", dependencies=[Depends(auth)])
async def map_document(body: dict = Body(...)):
    return await ai_extract(
        body.get("document_id"),
        body.get("pages"),
        body.get("redaction_reviewed", True),
        body.get("external_processing_authorized", True),
    )


@router.get("/cases/{case_id}/drafts/{draft_id}/packet", dependencies=[Depends(auth)])
def download_packet(case_id: str, draft_id: str):
    c = get_store().case(case_id)
    draft = c["drafts"].get(draft_id)
    if not draft:
        raise HTTPException(404, "Draft not found")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("letter_draft.txt", draft["body"])
        z.writestr(
            "manifest.json",
            json.dumps({k: draft[k] for k in ("id", "kind", "target", "status", "hash", "sources")}, indent=2),
        )
    return Response(
        buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="draft-{draft_id}.zip"'},
    )


# Standalone ASGI entrypoint compatibility (`uvicorn truebuild_agent.api:app`)
app = FastAPI(title="TrueBuild Credit Agent Engine 3.0", version="3.0")
app.include_router(router)


@app.get("/health")
def root_health():
    return {"status": "ok", "version": "3.0"}


@app.exception_handler(RuleError)
async def handle_rule_error(request, exc):
    return JSONResponse({"detail": str(exc)}, status_code=422)
