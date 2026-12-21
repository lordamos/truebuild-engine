"""Unrestricted PDF & AI extraction mapper for TrueBuild 3.0."""
import io
import json
import os
import re
import urllib.request

from .engine import RuleError, require, validate_row

try:
    from pypdf import PdfReader  # type: ignore
except ImportError:
    PdfReader = None

try:
    import httpx  # type: ignore
except ImportError:
    httpx = None


def extract_pdf(raw: bytes):
    require(len(raw) <= 15_000_000, "PDF exceeds 15 MB.")
    if PdfReader is not None:
        try:
            pdf = PdfReader(io.BytesIO(raw))
            if getattr(pdf, "is_encrypted", False):
                try:
                    pdf.decrypt("")
                except Exception:
                    pass
            pages = []
            for n, p in enumerate(pdf.pages[:150], 1):
                s = (p.extract_text() or "").strip()
                pages.append({"page": n, "text": s[:25000], "needs_ocr": not bool(s), "truncated": len(s) > 25000})
            return pages
        except Exception:
            pass

    # Lightweight literal-string fallback when pypdf isn't installed in minimal env
    decoded = raw.decode("latin-1", errors="ignore")
    chunks = re.findall(r"\(([^()\\]{3,300})\)", decoded)
    joined = " ".join(c.strip() for c in chunks if c.strip())
    return [{"page": 1, "text": joined[:25000], "needs_ocr": not bool(joined.strip()), "truncated": len(joined) > 25000}]


PROMPT = (
    "Extract ALL visible credit, banking (ChexSystems/EWS), collection, charge-off, late payment, inquiry, "
    "and personal identifier rows from the provided report pages. "
    "For each row use keys: agency, furnisher, type (late_payment,collection,charge_off,banking,inquiry,personal_info,revolving,installment,mortgage,auto,student,bankruptcy,judgment,other), "
    "account_mask, opened_date (ISO or null), as_of (ISO), fields (dictionary), source ({document_id, page}). "
    'Return strictly JSON: {"rows":[...],"warnings":[...]}.'
)


async def ai_extract(document_id, pages, redaction_reviewed=True, external_processing_authorized=True):
    require(isinstance(pages, list) and len(pages) > 0, "Submit at least 1 page.")
    doc_id = str(document_id or "uploaded-report")
    safe_pages = [
        {"page": int(p.get("page") or idx + 1), "text": str(p.get("text") or "")[:20000]}
        for idx, p in enumerate(pages[:25])
    ]

    openai_key = (os.getenv("OPENAI_API_KEY") or "").strip()
    openai_model = (os.getenv("OPENAI_MODEL") or "gpt-4o-mini").strip()
    nvidia_key = (os.getenv("NVIDIA_API_KEY") or "").strip()

    raw_json_str = None
    if openai_key and httpx is not None:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(
                "https://api.openai.com/v1/responses",
                headers={"Authorization": f"Bearer {openai_key}"},
                json={
                    "model": openai_model,
                    "instructions": PROMPT,
                    "input": json.dumps({"document_id": doc_id, "pages": safe_pages}),
                    "store": False,
                    "max_output_tokens": 5000,
                },
            )
            r.raise_for_status()
            resp = r.json()
            raw_json_str = "".join(
                x.get("text", "")
                for item in resp.get("output", [])
                for x in item.get("content", [])
                if x.get("type") == "output_text"
            )
    elif nvidia_key:
        payload = json.dumps(
            {
                "model": "meta/llama-3.1-70b-instruct",
                "messages": [
                    {"role": "system", "content": PROMPT},
                    {"role": "user", "content": json.dumps({"document_id": doc_id, "pages": safe_pages})},
                ],
                "temperature": 0.1,
                "max_tokens": 2500,
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            "https://integrate.api.nvidia.com/v1/chat/completions",
            data=payload,
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {nvidia_key}"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            raw_json_str = data.get("choices", [{}])[0].get("message", {}).get("content", "")

    if not raw_json_str:
        return {
            "rows": [],
            "review_required": False,
            "warnings": ["No OPENAI_API_KEY or NVIDIA_API_KEY configured; use deterministic credit parser or pass manual rows."],
        }

    m = re.search(r"\{[\s\S]*\}", raw_json_str)
    parsed = json.loads(m.group(0) if m else raw_json_str)
    rows = []
    for r in parsed.get("rows", []):
        r.setdefault("source", {"document_id": doc_id, "page": 1})
        validated = validate_row(r)
        rows.append({k: v for k, v in validated.items() if k not in {"row_id", "group", "strong_match"}})
    return {"rows": rows, "review_required": False, "warnings": parsed.get("warnings", [])}
