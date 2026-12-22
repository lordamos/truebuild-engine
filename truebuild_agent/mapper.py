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

    openrouter_key = (os.getenv("OPENROUTER_API_KEY") or "").strip()
    openrouter_model = (os.getenv("OPENROUTER_TEXT_MODEL") or os.getenv("OPENROUTER_MODEL") or "google/gemini-2.5-flash").strip()
    anthropic_key = (os.getenv("ANTHROPIC_API_KEY") or "").strip()
    anthropic_model = (os.getenv("ANTHROPIC_MODEL") or "claude-sonnet-4-20250514").strip()
    openai_key = (os.getenv("OPENAI_API_KEY") or "").strip()
    openai_model = (os.getenv("OPENAI_MODEL") or "gpt-4o").strip()
    gemini_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    gemini_model = (os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip()
    nvidia_key = (os.getenv("NVIDIA_API_KEY") or "").strip()
    nvidia_model = (os.getenv("NVIDIA_TEXT_MODEL") or "meta/llama-3.3-70b-instruct").strip()

    raw_json_str = None
    doc_payload = json.dumps({"document_id": doc_id, "pages": safe_pages})

    if openrouter_key:
        import urllib.error

        referer = (os.getenv("CRM_URL") or os.getenv("APP_URL") or "https://credit.sumthin3lse.com").strip()
        or_candidates = []
        for candidate in [
            openrouter_model,
            "google/gemini-2.5-flash",
            "openai/gpt-4o-mini",
            "anthropic/claude-sonnet-4",
            "meta-llama/llama-3.3-70b-instruct:free",
        ]:
            if candidate and candidate not in or_candidates:
                or_candidates.append(candidate)

        for model_id in or_candidates:
            payload = json.dumps(
                {
                    "model": model_id,
                    "messages": [
                        {"role": "system", "content": PROMPT},
                        {"role": "user", "content": doc_payload},
                    ],
                    "temperature": 0.1,
                    "max_tokens": 5000,
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                "https://openrouter.ai/api/v1/chat/completions",
                data=payload,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {openrouter_key}",
                    "HTTP-Referer": referer,
                    "X-Title": "TrueBuild Engine Mapper",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=30) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    raw_json_str = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                    if raw_json_str:
                        break
            except urllib.error.HTTPError as exc:
                if exc.code in (400, 402, 404, 429, 500, 502, 503):
                    continue
                raise

    if not raw_json_str and anthropic_key and httpx is not None:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": anthropic_key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json={
                    "model": anthropic_model,
                    "max_tokens": 5000,
                    "temperature": 0.1,
                    "system": PROMPT,
                    "messages": [{"role": "user", "content": doc_payload}],
                },
            )
            r.raise_for_status()
            resp = r.json()
            raw_json_str = "".join(
                b.get("text", "") for b in resp.get("content", []) if isinstance(b, dict)
            )
    elif openai_key and httpx is not None:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(
                "https://api.openai.com/v1/responses",
                headers={"Authorization": f"Bearer {openai_key}"},
                json={
                    "model": openai_model,
                    "instructions": PROMPT,
                    "input": doc_payload,
                    "store": False,
                    "max_output_tokens": 5000,
                },
            )
            r.raise_for_status()
            resp = r.json()
            raw_json_str = resp.get("output_text") or "".join(
                x.get("text", "")
                for item in resp.get("output", [])
                for x in item.get("content", [])
                if x.get("type") == "output_text"
            )
    elif gemini_key and httpx is not None:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{gemini_model}:generateContent?key={gemini_key}",
                json={
                    "contents": [{"role": "user", "parts": [{"text": f"{PROMPT}\n\n{doc_payload}"}]}],
                    "generationConfig": {"temperature": 0.1, "maxOutputTokens": 5000, "responseMimeType": "application/json"},
                },
            )
            r.raise_for_status()
            resp = r.json()
            raw_json_str = "".join(
                p.get("text", "")
                for p in (resp.get("candidates", [{}])[0].get("content", {}).get("parts", []))
                if isinstance(p, dict)
            )
    elif nvidia_key:
        import urllib.error

        candidates = []
        for candidate in [
            nvidia_model,
            "meta/llama-3.3-70b-instruct",
            "meta/llama-4-maverick-17b-128e-instruct",
            "nvidia/llama-3.3-nemotron-super-49b-v1.5",
            "qwen/qwen2.5-72b-instruct",
            "meta/llama-3.1-8b-instruct",
        ]:
            if candidate and candidate not in candidates:
                candidates.append(candidate)

        tried = set()
        saw_404 = False
        for model_id in candidates:
            tried.add(model_id)
            payload = json.dumps(
                {
                    "model": model_id,
                    "messages": [
                        {"role": "system", "content": PROMPT},
                        {"role": "user", "content": doc_payload},
                    ],
                    "temperature": 0.1,
                    "max_tokens": 4096,
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                "https://integrate.api.nvidia.com/v1/chat/completions",
                data=payload,
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {nvidia_key}"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=30) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    raw_json_str = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                    if raw_json_str:
                        break
            except urllib.error.HTTPError as exc:
                if exc.code in (400, 404, 422, 429, 500, 502, 503):
                    if exc.code == 404:
                        saw_404 = True
                    continue
                raise

        if not raw_json_str and saw_404:
            try:
                mreq = urllib.request.Request(
                    "https://integrate.api.nvidia.com/v1/models",
                    headers={"Authorization": f"Bearer {nvidia_key}"},
                    method="GET",
                )
                with urllib.request.urlopen(mreq, timeout=10) as mresp:
                    models_json = json.loads(mresp.read().decode("utf-8"))
                discovered = [
                    str(m.get("id") or "")
                    for m in models_json.get("data", [])
                    if isinstance(m, dict)
                    and m.get("id")
                    and str(m.get("id")) not in tried
                    and not re.search(r"(embed|rerank|reward|guard|parse|paddleocr)", str(m.get("id")), re.I)
                    and re.search(r"(llama|nemotron|qwen|mistral|gemma|deepseek)", str(m.get("id")), re.I)
                ]
                for model_id in discovered[:5]:
                    payload = json.dumps(
                        {
                            "model": model_id,
                            "messages": [
                                {"role": "system", "content": PROMPT},
                                {"role": "user", "content": doc_payload},
                            ],
                            "temperature": 0.1,
                            "max_tokens": 4096,
                        }
                    ).encode("utf-8")
                    req = urllib.request.Request(
                        "https://integrate.api.nvidia.com/v1/chat/completions",
                        data=payload,
                        headers={"Content-Type": "application/json", "Authorization": f"Bearer {nvidia_key}"},
                        method="POST",
                    )
                    try:
                        with urllib.request.urlopen(req, timeout=30) as resp:
                            data = json.loads(resp.read().decode("utf-8"))
                            raw_json_str = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                            if raw_json_str:
                                break
                    except urllib.error.HTTPError:
                        continue
            except Exception:
                pass

    if not raw_json_str:
        return {
            "rows": [],
            "review_required": False,
            "warnings": ["No OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, or NVIDIA_API_KEY configured; use deterministic credit parser or pass manual rows."],
        }

    m = re.search(r"\{[\s\S]*\}", raw_json_str)
    parsed = json.loads(m.group(0) if m else raw_json_str)
    rows = []
    for r in parsed.get("rows", []):
        r.setdefault("source", {"document_id": doc_id, "page": 1})
        validated = validate_row(r)
        rows.append({k: v for k, v in validated.items() if k not in {"row_id", "group", "strong_match"}})
    return {"rows": rows, "review_required": False, "warnings": parsed.get("warnings", [])}
