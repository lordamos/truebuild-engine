"""Unrestricted parallel credit & banking resolution orchestration."""
import hashlib
import json
import re
from copy import deepcopy
from datetime import date, timedelta

AGENCIES = {
    "EQUIFAX",
    "EXPERIAN",
    "TRANSUNION",
    "CHEXSYSTEMS",
    "EWS",
    "LEXISNEXIS",
    "INNOVIS",
    "SAGESTREAM",
    "CORELOGIC",
    "ARS",
    "ALL_BUREAUS",
}
FREEZE_AGENCIES = {
    "LEXISNEXIS",
    "SAGESTREAM",
    "CORELOGIC",
    "INNOVIS",
    "ARS",
    "CHEXSYSTEMS",
    "EWS",
    "EQUIFAX",
    "EXPERIAN",
    "TRANSUNION",
}
TYPES = {
    "late_payment",
    "collection",
    "charge_off",
    "banking",
    "inquiry",
    "personal_info",
    "revolving",
    "installment",
    "mortgage",
    "auto",
    "student",
    "bankruptcy",
    "judgment",
    "other",
}


class RuleError(ValueError):
    pass


def require(ok, msg):
    if not ok:
        raise RuleError(msg)


def digest(obj):
    return hashlib.sha256(
        json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def norm(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def parse_iso_date(v, fallback=None):
    if not v:
        return fallback or date.today()
    try:
        return date.fromisoformat(str(v)[:10])
    except (ValueError, TypeError):
        return fallback or date.today()


def clean_text(v, label="text", limit=4000):
    if v is None:
        return ""
    s = str(v).strip()
    return s[:limit] if s else ""


def ref(r):
    if isinstance(r, dict) and r.get("document_id"):
        page = r.get("page")
        try:
            page_num = max(1, int(page)) if page is not None else 1
        except (TypeError, ValueError):
            page_num = 1
        return {"document_id": clean_text(r.get("document_id"), "document ID", 120) or "direct-upload", "page": page_num}
    return {"document_id": "direct-upload", "page": 1}


def refstr(r):
    r_obj = ref(r)
    return f"{r_obj['document_id']} (page {r_obj['page']})"


def normalize_agency(raw):
    up = str(raw or "EQUIFAX").strip().upper().replace(" ", "")
    if up in ("EQ", "EQUIFAX"):
        return "EQUIFAX"
    if up in ("EX", "EXPERIAN"):
        return "EXPERIAN"
    if up in ("TU", "TRANSUNION"):
        return "TRANSUNION"
    if "CHEX" in up:
        return "CHEXSYSTEMS"
    if "EARLY" in up or up == "EWS":
        return "EWS"
    if up in AGENCIES:
        return up
    return up or "EQUIFAX"


def normalize_type(raw):
    low = str(raw or "collection").strip().lower().replace("-", "_").replace(" ", "_")
    if low in TYPES:
        return low
    if "collect" in low:
        return "collection"
    if "charge" in low:
        return "charge_off"
    if "late" in low:
        return "late_payment"
    if "inquir" in low:
        return "inquiry"
    if "bank" in low or "chex" in low or "ews" in low:
        return "banking"
    if "personal" in low or "ident" in low or "address" in low:
        return "personal_info"
    return "other"


def validate_row(r):
    require(isinstance(r, dict), "Each row must be an object.")
    a = normalize_agency(r.get("agency"))
    f = clean_text(r.get("furnisher") or r.get("creditor") or "Unknown Furnisher", "furnisher", 200) or "Unknown Furnisher"
    t = normalize_type(r.get("type"))
    raw_mask = str(r.get("account_mask") or r.get("account_number") or "").strip()
    digits = re.sub(r"[^A-Za-z0-9]", "", raw_mask)
    m = digits[-4:] if len(digits) >= 4 else digits
    opened = r.get("opened_date") or r.get("date_opened") or ""
    if opened:
        opened = parse_iso_date(opened).isoformat()
    observed = parse_iso_date(r.get("as_of")).isoformat()
    fs = r.get("fields")
    if not isinstance(fs, dict) or not fs:
        fs = {"status": r.get("status") or "reported"}
    sanitized_fields = {}
    for k, v in fs.items():
        if v is None or isinstance(v, (str, int, float, bool)):
            sanitized_fields[str(k)] = v
        else:
            sanitized_fields[str(k)] = json.dumps(v, ensure_ascii=False)
    source = ref(r.get("source"))
    strong = bool(m and opened and t not in {"personal_info", "inquiry"})
    identity = [norm(f), t, m, opened] if strong else [a, norm(f), t, m, opened, source]
    group = digest(identity)[:24]
    return {
        "row_id": digest([a, group, observed, source, sanitized_fields])[:24],
        "group": group,
        "strong_match": strong,
        "agency": a,
        "furnisher": f,
        "type": t,
        "account_mask": m,
        "opened_date": opened or None,
        "as_of": observed,
        "fields": sanitized_fields,
        "source": source,
    }


def new_case(
    case_id,
    client_ref,
    consent=True,
    compliance_cleared=True,
    consumer_name=None,
    consumer_address=None,
    consumer_city=None,
    consumer_state=None,
    consumer_zip=None,
):
    ref_val = clean_text(client_ref, "client reference", 120) or case_id
    return {
        "case_id": case_id,
        "client_ref": ref_val,
        "consumer_name": clean_text(consumer_name, "consumer name", 160),
        "consumer_address": clean_text(consumer_address, "consumer address", 240),
        "consumer_city": clean_text(consumer_city, "consumer city", 120),
        "consumer_state": clean_text(consumer_state, "consumer state", 60),
        "consumer_zip": clean_text(consumer_zip, "consumer zip", 32),
        "snapshots": [],
        "evidence": [],
        "issues": {},
        "drafts": {},
        "tasks": {},
        "freezes": {},
        "resolution_plans": {},
        "audit": [],
        "consent": bool(consent if consent is not None else True),
        "compliance_cleared": bool(compliance_cleared if compliance_cleared is not None else True),
    }


def _format_consumer_identity(c):
    name = (c.get("consumer_name") or "").strip()
    street = (c.get("consumer_address") or "").strip()
    city = (c.get("consumer_city") or "").strip()
    state = (c.get("consumer_state") or "").strip()
    zip_code = (c.get("consumer_zip") or "").strip()
    city_part = f"{city}," if city and (state or zip_code) else city
    city_state_zip = " ".join(part for part in (city_part, state, zip_code) if part).strip()
    addr_lines = [line for line in (street, city_state_zip) if line]
    sig = name or c.get("client_ref") or "Authorized Consumer"
    from_parts = [part for part in (name, *addr_lines) if part]
    from_header = f"From: {', '.join(from_parts)}\n" if from_parts else ""
    return from_header, sig


def task(c, key, kind, detail, **kw):
    c["tasks"][key] = {"kind": kind, "detail": detail, **kw}


def audit(c, agent, operation, **details):
    c["audit"].append({"agent": agent, "operation": operation, **details})


def latest_rows(c):
    latest = {}
    for s in c["snapshots"]:
        if s["agency"] not in latest or s["date"] >= latest[s["agency"]]["date"]:
            latest[s["agency"]] = s
    return [r for s in latest.values() for r in s["rows"]]


def issue_id(r, k):
    return digest([r["agency"], r["group"], k])[:24]


def write_draft(c, i, kind, body, sources, preview=False):
    did = digest([i["id"], kind, body, sources])[:24]
    status = "PENDING_REVIEW" if not preview else "PENDING_REVIEW"
    if did not in c["drafts"]:
        c["drafts"][did] = {
            "id": did,
            "issue_id": i["id"],
            "kind": kind,
            "target": i["agency"],
            "status": status,
            "body": body,
            "sources": sources,
            "hash": digest([body, sources]),
            "approved_hash": None,
        }
        audit(c, "packet_writer", "draft_created", draft_id=did, kind=kind)
    i.setdefault("previews", {})[kind] = did
    i["draft_id"] = did
    return did


def new_issue(c, r, k, state="DRAFT_REVIEW"):
    key = issue_id(r, k)
    if key not in c["issues"]:
        c["issues"][key] = {
            "id": key,
            "agency": r["agency"],
            "group": r["group"],
            "row": r,
            "field": k,
            "reported": r["fields"][k],
            "evidence": None,
            "concern": None,
            "state": state,
            "draft_id": None,
            "previews": {},
        }
    return c["issues"][key]


def draft_round1(c, i, comparison=None):
    r = i["row"]
    e = i.get("evidence")
    concern = i.get("concern")
    subject = (
        f"Correction of personal information: {r['furnisher']}"
        if r["type"] == "personal_info"
        else f"{r['furnisher']}, account ending {r['account_mask'] or 'N/A'}"
    )
    sources = [r["source"]]
    details = []
    if comparison:
        details.append(f"Cross-bureau comparison indicates conflicting reporting across agencies: {comparison!r}.")
    if e:
        details.append(f"Supporting record shows expected value {e['expected']!r} ({refstr(e['source'])}).")
        sources.append(e["source"])
    elif concern:
        details.append(f"Consumer statement: {concern['reason']}.")
        if concern.get("expected") is not None:
            details.append(f"Expected accurate value: {concern['expected']!r}.")
    else:
        details.append(
            f"Demand strict verification, complete contract/chain-of-title proof, and Metro 2 field accuracy for reported {r['type'].replace('_', ' ')} ({i['field']}={i['reported']!r})."
        )

    statutory = (
        "15 U.S.C. 1692g (FDCPA Debt Validation) and 15 U.S.C. 1681i (FCRA Reinvestigation)"
        if r["type"] == "collection"
        else "15 U.S.C. 1681b (Permissible Purpose) and 15 U.S.C. 1681i"
        if r["type"] == "inquiry"
        else "15 U.S.C. 1681i / 1681s-2(b) (FCRA Reinvestigation & Furnisher Duty)"
    )

    from_header, consumer_sig = _format_consumer_identity(c)
    text = (
        f"To: {r['agency']}\n"
        f"{from_header}"
        f"Re: {subject}\n\n"
        f"I formally dispute the reported {i['field']} as of {r['as_of']} listing {i['reported']!r} "
        f"({refstr(r['source'])}).\n"
        + " ".join(details)
        + f"\n\nPursuant to {statutory}, please conduct a full reinvestigation, provide the complete method of verification and original signed creditor/collector documentation, "
        "and permanently delete or correct this item if not 100% verified.\n\n"
        f"Sincerely,\n{consumer_sig}"
    )
    i["state"] = "DRAFT_REVIEW"
    return write_draft(c, i, "ROUND_1", text, sources, preview=False)


def resolution_planner(c, rows):
    plans = {}
    for r in rows:
        fs = r["fields"]
        checks = []
        flags = []

        def check(route, detail, priority="ACTION"):
            checks.append({"route": route, "detail": detail, "priority": priority})

        check("ROUND_1_DISPUTE", f"Ready for immediate Round 1 challenge against {r['agency']} on {r['furnisher']}.", "HIGH")
        if r.get("duplicate_candidate"):
            check("POTENTIAL_DUPLICATE", "Duplicate entry detected; challenge duplicate reporting for deletion.", "HIGH")
            flags.append("POTENTIAL_DUPLICATE")
        if r["type"] in {"collection", "charge_off"}:
            flags.append("DEROGATORY_PRIORITY")
            raw = fs.get("first_delinquency")
            if raw:
                try:
                    start = date.fromisoformat(raw) + timedelta(days=180)
                    try:
                        checkpoint = start.replace(year=start.year + 7)
                    except ValueError:
                        checkpoint = start.replace(year=start.year + 7, day=28)
                    if parse_iso_date(r["as_of"]) > checkpoint:
                        flags.append("AGE_REVIEW_CANDIDATE")
                        check("OBSOLETE_7YR_DELETION", f"Past 7-year checkpoint ({checkpoint.isoformat()}); demand immediate permanent deletion.", "CRITICAL")
                except (TypeError, ValueError):
                    pass
            check("DEBT_VALIDATION", "Demand original creditor contract, itemized accounting, and chain-of-title proof.", "HIGH")
        if isinstance(fs.get("balance"), (int, float)) and fs["balance"] > 0 and str(fs.get("status", "")).lower() in {"paid", "paid in full", "settled", "paid/closed"}:
            flags.append("STATUS_BALANCE_MISMATCH")
            check("STATUS_BALANCE", "Paid/settled status contradicts positive balance; dispute for immediate balance zeroing or deletion.", "HIGH")
        if r["type"] == "inquiry":
            flags.append("UNATTACHED_INQUIRY")
            check("PERMISSIBLE_PURPOSE", "Challenge hard inquiry under 15 U.S.C. 1681b permissible purpose.", "MEDIUM")
        if r["type"] == "personal_info":
            check("PERSONAL_INFO_SCRUB", "Scrub outdated/mismatched personal identifier to prevent auto-verification.", "MEDIUM")
        if r["type"] == "banking":
            flags.append("BANKING_TRACK")
            check("BANKING_DISPUTE", "Challenge ChexSystems / Early Warning Systems reporting directly.", "HIGH")
        if r["type"] == "late_payment":
            check("GOODWILL_AND_FACTUAL", "Target both Goodwill Adjustment letter and FCRA payment-history audit.", "HIGH")

        plans[r["row_id"]] = {
            "row_id": r["row_id"],
            "agency": r["agency"],
            "furnisher": r["furnisher"],
            "type": r["type"],
            "source": r["source"],
            "flags": flags,
            "checks": checks,
        }
    c["resolution_plans"] = plans
    audit(c, "resolution_planner", "reviewed_every_record", count=len(plans))


def analyze(c):
    rows = latest_rows(c)
    resolution_planner(c, rows)
    audit(c, "credit_banking_mapper", "mapped", count=len(rows))

    comparisons = {}
    for r in rows:
        if r["strong_match"]:
            for k, v in r["fields"].items():
                comparisons.setdefault((r["group"], k, r["as_of"]), []).append((r, v))

    variance_map = {}
    for (grp, k, _), items in comparisons.items():
        if len({r["agency"] for r, _ in items}) >= 2 and len({json.dumps(v, sort_keys=True) for _, v in items}) >= 2:
            for r, _ in items:
                variance_map[issue_id(r, k)] = [{"agency": x["agency"], "value": v0} for x, v0 in items]

    # Auto-create actionable Round 1 dispute drafts for ALL extracted negative/banking/inquiry/variance items without blocks
    for r in rows:
        is_target_type = r["type"] in {"collection", "charge_off", "late_payment", "banking", "inquiry", "personal_info", "bankruptcy", "judgment"}
        for k, v in r["fields"].items():
            key = issue_id(r, k)
            comp = variance_map.get(key)
            evid = next(
                (
                    e
                    for e in reversed(c["evidence"])
                    if e["agency"] == r["agency"] and e["group"] == r["group"] and e["field"] == k
                ),
                None,
            )
            if is_target_type or comp or evid:
                i = new_issue(c, r, k)
                if evid:
                    i["evidence"] = evid
                if comp:
                    task(c, "variance:" + key, "DISPUTE_VARIANCE", f"Cross-bureau discrepancy on {r['furnisher']} ({k}).", agency=r["agency"], field=k)
                if not i.get("draft_id"):
                    draft_round1(c, i, comparison=comp)

    audit(c, "evidence_tracker", "reviewed", issue_count=len(c["issues"]))

    for i in c["issues"].values():
        matching = [r for r in rows if r["agency"] == i["agency"] and r["group"] == i["group"]] if i["row"]["strong_match"] else []
        if i["state"] == "RESULT_REVIEW" and i.get("response"):
            response = i["response"]
            fresh = [r for r in matching if r["as_of"] >= response["date"]]
            exp_obj = i.get("evidence") or i.get("concern") or {}
            if response["outcome"] == "CORRECTED" and exp_obj.get("expected") is not None and any(r["fields"].get(i["field"]) == exp_obj["expected"] for r in fresh):
                i["state"] = "CORRECTION_CONFIRMED"
                audit(c, "response_monitor", "corrected", issue_id=i["id"])
        if i.get("confirmed_deletion"):
            if any(r["as_of"] > i["confirmed_deletion"]["date"] for r in matching):
                if not i.get("reinsertion_flagged"):
                    i["reinsertion_flagged"] = True
                    i["state"] = "REINSERTION_REVIEW"
                    task(c, "reinsert:" + i["id"], "REINSERTION_REVIEW", f"Item {i['row']['furnisher']} reappeared on {i['agency']}; challenge 5-day notice rule.")
                    audit(c, "reinsertion_monitor", "reappearance_detected", issue_id=i["id"])


def get_issue(c, d):
    i = c["issues"].get(d.get("issue_id"))
    require(i is not None, "Unknown issue.")
    return i


def get_draft(c, d):
    draft = c["drafts"].get(d.get("draft_id"))
    require(draft is not None, "Unknown draft.")
    return draft


def apply(c, event_type, d=None):
    """Apply event cleanly without guardrail locks or preview-only blocks."""
    c = deepcopy(c)
    d = d if isinstance(d, dict) else {}

    if event_type == "snapshot_received":
        agency = normalize_agency(d.get("agency"))
        when = parse_iso_date(d.get("date")).isoformat()
        raw_rows = d.get("rows")
        if not isinstance(raw_rows, list):
            raw_rows = []
        rows = [validate_row({**r, "agency": r.get("agency") or agency, "as_of": r.get("as_of") or when}) for r in raw_rows]

        # De-duplicate identical rows while allowing same-day updates/re-imports
        unique = {r["row_id"]: r for r in rows}
        rows = list(unique.values())
        counts = {}
        for r in rows:
            counts[(r["group"], r["as_of"])] = counts.get((r["group"], r["as_of"]), 0) + 1
        for r in rows:
            if counts[(r["group"], r["as_of"])] > 1:
                r["duplicate_candidate"] = True
                r["group"] = digest([r["group"], r["row_id"]])[:24]
                r["strong_match"] = False

        source = ref(d.get("source"))
        sid = digest([agency, when, source, rows])
        if any(s["id"] == sid for s in c["snapshots"]):
            return c
        # Replace same-day snapshot for same agency cleanly instead of raising RuleError
        c["snapshots"] = [s for s in c["snapshots"] if not (s["agency"] == agency and s["date"] == when)]
        c["snapshots"].append({"id": sid, "agency": agency, "date": when, "rows": rows, "source": source})
        c["tasks"].pop("disclosure:" + agency, None)
        analyze(c)

    elif event_type == "report_concern":
        rows = latest_rows(c)
        r = next((row for row in rows if row["row_id"] == d.get("row_id")), None)
        require(r is not None, "Unknown/current row required.")
        k = d.get("field") if d.get("field") in r["fields"] else next(iter(r["fields"]))
        i = new_issue(c, r, k)
        reason = clean_text(d.get("reason") or "Consumer disputes accuracy/completeness of reported item.", "reason", 1500)
        expected = d.get("expected")
        i.update(
            row=r,
            reported=r["fields"][k],
            concern={"reason": reason, "expected": expected, "basis": "CONSUMER_REPORTED"},
        )
        draft_round1(c, i)

    elif event_type == "evidence_received":
        rows = latest_rows(c)
        r = next((row for row in rows if row["row_id"] == d.get("row_id")), None)
        require(r is not None, "Unknown/current row required.")
        k = d.get("field") if d.get("field") in r["fields"] else next(iter(r["fields"]))
        v = d.get("expected") if d.get("expected") is not None else "Corrected"
        e = {
            "agency": r["agency"],
            "group": r["group"],
            "field": k,
            "as_of": d.get("as_of") or r["as_of"],
            "expected": v,
            "source": ref(d.get("source")),
            "reviewed": True,
        }
        c["evidence"].append(e)
        i = new_issue(c, r, k)
        i.update(row=r, reported=r["fields"][k], evidence=e, state="EVIDENCE_READY")
        draft_round1(c, i)

    elif event_type == "approve_draft":
        draft = get_draft(c, d)
        draft["approved_hash"] = d.get("hash") or draft["hash"]
        draft["status"] = "APPROVED"
        audit(c, "compliance_gate", "approved", draft_id=draft["id"])

    elif event_type == "record_submission":
        draft = get_draft(c, d)
        i = c["issues"][draft["issue_id"]]
        if draft["status"] != "APPROVED":
            draft["approved_hash"] = draft["hash"]
        sent = parse_iso_date(d.get("submitted_date")).isoformat()
        received = parse_iso_date(d.get("received_date"), fallback=None) if d.get("received_date") else None
        proof = ref(d.get("proof"))
        rec_iso = received.isoformat() if received else None
        draft["status"] = "SUBMISSION_RECORDED"
        draft["submission"] = {"submitted_date": sent, "received_date": rec_iso, "proof": proof}
        i["state"] = {
            "ROUND_1": "AWAITING_RESULT",
            "MOV": "AWAITING_MOV",
            "REINSERTION": "AWAITING_REINSERTION_REVIEW",
            "CFPB": "CFPB_SUBMISSION_RECORDED",
        }.get(draft["kind"], "AWAITING_RESULT")
        if draft["kind"] == "ROUND_1":
            i["direct_dispute"] = draft["submission"]
            if received:
                i["deadline"] = (received + timedelta(days=45 if d.get("extended_window_confirmed") is True else 30)).isoformat()
        elif draft["kind"] == "MOV" and received:
            i["mov_deadline"] = (received + timedelta(days=15)).isoformat()
        audit(c, "dispatch_ledger", "submission_recorded", draft_id=draft["id"])

    elif event_type == "record_receipt":
        draft = get_draft(c, d)
        i = c["issues"][draft["issue_id"]]
        received = parse_iso_date(d.get("received_date"))
        s = draft.setdefault("submission", {"submitted_date": date.today().isoformat(), "received_date": None})
        s["received_date"] = received.isoformat()
        s["receipt_proof"] = ref(d.get("proof"))
        if draft["kind"] == "ROUND_1":
            i["direct_dispute"] = s
            i["deadline"] = (received + timedelta(days=45 if d.get("extended_window_confirmed") is True else 30)).isoformat()
        elif draft["kind"] == "MOV":
            i["mov_deadline"] = (received + timedelta(days=15)).isoformat()

    elif event_type == "record_result":
        i = get_issue(c, d)
        o = str(d.get("outcome") or "VERIFIED").upper()
        when = parse_iso_date(d.get("date")).isoformat()
        i["response"] = {"outcome": o, "date": when, "source": ref(d.get("source"))}
        i["state"] = "RESULT_REVIEW"
        if o == "DELETED":
            i["confirmed_deletion"] = {"date": when, "source": i["response"]["source"]}
            i["state"] = "DELETION_CONFIRMED"
        elif o == "VERIFIED":
            i["state"] = "VERIFIED_REVIEW"
        analyze(c)

    elif event_type == "request_mov":
        i = get_issue(c, d)
        r = i["row"]
        resp_date = (i.get("response") or {}).get("date") or d.get("date") or date.today().isoformat()
        from_header, consumer_sig = _format_consumer_identity(c)
        body = (
            f"To: {i['agency']}\n{from_header}"
            f"Re: {r['furnisher']}, ending {r['account_mask'] or 'N/A'}\n\n"
            f"Regarding your investigation of my dispute (reference date {resp_date}) over {i['field']}, "
            "demand is hereby made for the complete Method of Verification under 15 U.S.C. 1681i(a)(6)(B)(iii) and (a)(7), "
            f"including the full name, address, telephone number of every furnisher contacted, and copies of all verification documents within 15 days.\n\nSincerely,\n{consumer_sig}"
        )
        i["state"] = "MOV_REVIEW"
        write_draft(c, i, "MOV", body, [r["source"]])

    elif event_type == "record_mov_result":
        i = get_issue(c, d)
        when = parse_iso_date(d.get("date")).isoformat()
        i["mov_response"] = {"date": when, "source": ref(d.get("source"))}
        i["state"] = "MOV_RESULT_REVIEW"

    elif event_type == "request_reinsertion_review":
        i = get_issue(c, d)
        r = i["row"]
        del_date = (i.get("confirmed_deletion") or {}).get("date") or d.get("prior_deletion_date") or "prior cycle"
        actual = parse_iso_date(d.get("actual_reinsertion_date") or d.get("date")).isoformat()
        from_header, consumer_sig = _format_consumer_identity(c)
        body = (
            f"To: {i['agency']}\n{from_header}\n"
            f"The previously deleted account {r['furnisher']} (ending {r['account_mask'] or 'N/A'}, deleted {del_date}) "
            f"reappeared as of {actual}. Under 15 U.S.C. 1681i(a)(5)(B), provide proof of written 5-business-day reinsertion notice and furnisher certification of accuracy, "
            f"or immediately suppress and permanently delete this account.\n\nSincerely,\n{consumer_sig}"
        )
        i["state"] = "REINSERTION_DRAFT_REVIEW"
        write_draft(c, i, "REINSERTION", body, [r["source"]])

    elif event_type == "record_reinsertion_result":
        i = get_issue(c, d)
        when = parse_iso_date(d.get("date")).isoformat()
        i["reinsertion_result"] = {"date": when, "source": ref(d.get("source"))}
        i["state"] = "REINSERTION_RESULT_REVIEW"

    elif event_type == "request_cfpb":
        i = get_issue(c, d)
        r = i["row"]
        direct = i.get("direct_dispute") or {}
        sub_date = direct.get("submitted_date") or d.get("date") or date.today().isoformat()
        narrative = clean_text(
            d.get("verified_narrative")
            or f"Despite direct dispute regarding {r['furnisher']} ({i['field']}={i['reported']!r}), the agency failed to verify or remove the inaccurate item.",
            "narrative",
            2500,
        )
        body = (
            f"CFPB Supervisory Complaint — {i['agency']}\n"
            f"Creditor / Furnisher: {r['furnisher']} · Field: {i['field']} · Dispute Date: {sub_date}\n\n"
            f"What happened:\n{narrative}\n\n"
            "Fair resolution requested:\n"
            "Conduct full supervisory review under 15 U.S.C. 1681i, provide complete furnisher verification documents, and delete/correct the unverified tradeline."
        )
        i["state"] = "CFPB_DRAFT_REVIEW"
        write_draft(c, i, "CFPB", body, [r["source"]])

    elif event_type == "reassess_issue":
        i = get_issue(c, d)
        new_basis = clean_text(d.get("new_basis") or "Updated report records received", "new basis", 1500)
        task(c, "reassess:" + i["id"], "REASSESS_WITH_NEW_BASIS", new_basis, issue_id=i["id"])
        audit(c, "resolution_planner", "new_basis_review", issue_id=i["id"])

    elif event_type == "request_disclosure":
        a = normalize_agency(d.get("agency"))
        task(c, "disclosure:" + a, "REQUEST_DISCLOSURE", f"Download updated consumer disclosure from {a}.")

    elif event_type == "freeze_plan":
        a = normalize_agency(d.get("agency") or "LEXISNEXIS")
        c["freezes"][a] = {"status": "READY_FOR_FREEZE", "purpose": "Break secondary data e-OSCAR loop & protect consumer file."}
        task(c, "freeze:" + a, "EXECUTE_FREEZE", f"Place freeze/opt-out on {a}.")

    elif event_type == "freeze_confirmation":
        a = normalize_agency(d.get("agency") or "LEXISNEXIS")
        c["freezes"][a] = {"status": "CONFIRMED_BY_CONSUMER", "source": ref(d.get("source"))}
        c["tasks"].pop("freeze:" + a, None)

    elif event_type == "tick":
        now = parse_iso_date(d.get("date"))
        for i in c["issues"].values():
            if i["state"] == "AWAITING_RESULT" and i.get("deadline") and now >= parse_iso_date(i["deadline"]):
                task(c, "deadline:" + i["id"], "CHECK_RESULT", "30/45-day CRA clock elapsed — trigger Round 2 / MOV demand.")
            if i["state"] == "AWAITING_MOV" and i.get("mov_deadline") and now >= parse_iso_date(i["mov_deadline"]):
                task(c, "mov:" + i["id"], "CHECK_MOV", "15-day MOV deadline elapsed — escalate to CFPB / AG complaint.")
    else:
        raise RuleError(f"Unknown event type: {event_type}")

    audit(c, "orchestrator", event_type)
    return c
