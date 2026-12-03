"""Rank nearby counters and verify simulated payments against trusted records."""

from binascii import crc_hqx
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from hashlib import sha256
import hmac
from math import exp, hypot
import os
import re
from time import time_ns
from uuid import uuid4

from .demo_data import (
    HISTORY, LOCATIONS_BY_ID, SCENARIOS, SHOPS, SHOPS_BY_ID, Shop, public_case, public_invoice, public_payment_intent,
)
from .payment_qr import REVIEW, read_payment_qr

MAX_AMOUNT = 10_000_000
DRAFT_TTL_MS = 5 * 60 * 1000
TRUSTFLOW_TTL_MS = 5 * 60 * 1000
ORDER_CODE = re.compile(r"[A-Z0-9-]{1,24}")
PAYEE_ID = re.compile(r"DEMO-PAYEE-[0-9]{4}")
SESSION_ID = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")
TRUSTFLOW_ID = SESSION_ID
TRUSTFLOW_SIGNATURE = re.compile(r"[0-9a-f]{64}")
TRUSTFLOW_CASE_ID = re.compile(r"TF-[A-F0-9]{8}")
TRUSTFLOW_PREFIX = "QTF1"
TRUSTFLOW_POLICY_VERSION = "trustflow-v1"


class RequestError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Intent:
    shop: Shop | None = None
    invoice: dict | None = None
    source: str = ""
    prompt: str = ""
    candidates: tuple[Shop, ...] = SHOPS


@dataclass(frozen=True)
class DecodedQr:
    recipient: str
    amount: int | None
    order: str | None


@dataclass(frozen=True)
class DecodedTrustflow:
    intent_id: str
    signature: str


TRAINING_EXAMPLES = (
    ((.99, .90, .95), 1), ((.89, .68, .92), 1), ((.99, 0, 0), 1),
    ((.67, .98, .94), 1), ((.76, .45, .80), 1), ((.89, .31, .42), 1),
    ((.71, .78, .52), 1), ((.81, .65, .33), 1), ((.78, 0, 0), 1),
    ((.02, .81, .92), 0), ((.21, .50, .34), 0), ((.32, 0, 0), 0),
    ((.50, .08, .05), 0), ((.06, 0, 0), 0), ((.24, .71, .80), 0),
    ((.44, .20, .52), 0), ((.41, .52, .20), 0), ((.31, .47, .89), 0),
)


def sigmoid(score):
    return 1 / (1 + exp(-score))


def train_ranker():
    weights = [0.0, 0.0, 0.0, 0.0]
    for _ in range(500):
        for features, label in TRAINING_EXAMPLES:
            inputs = (1, *features)
            error = label - sigmoid(sum(feature * weight for feature, weight in zip(inputs, weights)))
            for index, feature in enumerate(inputs):
                penalty = .001 * weights[index] if index else 0
                weights[index] += .15 * (error * feature - penalty)
    return tuple(weights)


WEIGHTS = train_ranker()


def rank_nearby(location, with_history):
    radius = max(35, location.accuracy * 2)
    ranked = []
    for shop in SHOPS:
        distance = hypot(location.x - shop.x, location.y - shop.y)
        if distance > radius:
            continue
        visits = HISTORY[shop.id] if with_history else ()
        frequency = min(sum(visit.count for visit in visits) / 6, 1)
        time_affinity = max((1 - abs(visit.hour - location.hour) / 4 for visit in visits), default=0)
        features = (1, 1 - distance / radius, frequency, max(0, time_affinity))
        score = sigmoid(sum(weight * feature for weight, feature in zip(WEIGHTS, features)))
        ranked.append((shop, distance, score))
    return sorted(ranked, key=lambda item: (-item[2], item[1]))


def money(amount):
    return f"{amount:,}".replace(",", ".") + " ₫"


def mask(recipient):
    return f"•••• {recipient[-4:]}"


def note(trace, tool, title, message):
    trace.append({"tool": tool, "title": title, "message": message})


def amount_value(value):
    if type(value) not in (int, float) or not 1 <= value <= MAX_AMOUNT or value != int(value):
        raise RequestError(f"Nhập số tiền nguyên từ 1 đến {money(MAX_AMOUNT)}.")
    return int(value)


def normalize_order(value):
    if value is None:
        return ""
    if not isinstance(value, str):
        raise RequestError("Mã đơn cần ở dạng văn bản.")
    code = value.strip().upper()
    if code and not ORDER_CODE.fullmatch(code):
        raise RequestError("Mã đơn chỉ gồm chữ, số và dấu gạch ngang.")
    return code


def find_invoice(state, code):
    return next((invoice for invoice in state["invoices"] if invoice["code"] == code), None)


def resolve_intent(state, data, trace, location_choice=None):
    code = normalize_order(data.get("order"))
    merchant = data.get("merchant")
    position = data.get("location")
    shop = SHOPS_BY_ID.get(merchant) if isinstance(merchant, str) else None
    location = LOCATIONS_BY_ID.get(position) if isinstance(position, str) else None
    if merchant not in (None, "") and shop is None:
        raise RequestError("Quầy đã chọn không tồn tại.")
    if position not in (None, "") and location is None:
        raise RequestError("Vị trí mô phỏng đã chọn không tồn tại.")

    if code:
        invoice = find_invoice(state, code)
        message = (
            f"Tìm thấy {code} với số tiền {money(invoice['amount'])}."
            if invoice else f"Chưa tìm thấy hóa đơn {code}."
        )
        note(trace, "lookup_invoice", "Tra hóa đơn thu ngân", message)
        if not invoice:
            return Intent(prompt="Kiểm tra mã trên phiếu của quầy và nhập lại.")
        invoice_shop = SHOPS_BY_ID[invoice["shop"]]
        if shop and shop.id != invoice_shop.id:
            return Intent(
                prompt=f"Mã {code} thuộc {invoice_shop.name}. Hãy kiểm tra quầy đã chọn.",
                candidates=(invoice_shop, shop),
            )
        if invoice["status"] != "open":
            return Intent(prompt="Hóa đơn này đã được thanh toán. Bạn có thể xem lại giao dịch hoặc dùng một hóa đơn mới.")
        return Intent(shop=invoice_shop, invoice=invoice, source="invoice")

    if shop:
        note(trace, "select_merchant", "Nhận quầy khách chọn", f"{shop.name} được dùng để tra hồ sơ.")
        return Intent(shop=shop, source="manual")
    if not location:
        note(trace, "request_context", "Hỏi quầy hoặc mã đơn", "Phiên chưa bật vị trí mô phỏng.")
        return Intent(prompt="Chọn quầy hoặc nhập mã đơn trên phiếu.")

    with_history = data.get("history") is True and not state["historyCleared"]
    ranked = rank_nearby(location, with_history)
    note(trace, "nearby_merchants", "Tìm quầy trong vùng vị trí",
         f"{len(ranked)} quầy gần điểm mô phỏng, sai số ±{location.accuracy} m.")
    note(trace, "rank_merchants", "Xếp hạng quầy",
         "Dùng khoảng cách, lượt mua và khung giờ trong lịch sử mô phỏng."
         if with_history else "Dùng khoảng cách ước tính.")

    overlaps = len(ranked) > 1 and all(item[1] <= location.accuracy for item in ranked[:2])
    close_scores = len(ranked) > 1 and ranked[0][2] - ranked[1][2] < .10
    if location_choice is None:
        note(trace, "local_ranker", "Đề xuất cục bộ", "Máy chủ đang dùng mô hình xếp hạng cục bộ.")
    else:
        selected = SHOPS_BY_ID.get(location_choice)
        if selected:
            message = f"Gemini đề xuất {selected.name} từ khoảng cách và sai số mô phỏng."
        elif location_choice == "ask":
            message = "Gemini cần thêm căn cứ để xác định quầy."
        else:
            message = "Chưa lấy được đề xuất từ Gemini. Hãy dùng mã trên phiếu hoặc chọn quầy."
        note(trace, "gemini", "Tham khảo Gemini", message)
    disagrees = location_choice is not None and (not ranked or location_choice != ranked[0][0].id)
    if not ranked or overlaps or close_scores or ranked[0][1] > location.accuracy + 12 or disagrees:
        prompt = (
            "Cả hai quầy cùng nằm trong vùng sai số. Nhập mã trên phiếu hoặc chọn đúng quầy."
            if overlaps else "Nhập mã trên phiếu hoặc chọn quầy để xác định nơi thanh toán."
        )
        note(trace, "request_context", "Yêu cầu thêm căn cứ", prompt)
        return Intent(prompt=prompt, candidates=tuple(item[0] for item in ranked) or SHOPS)
    return Intent(shop=ranked[0][0], source="ranked")


def local_suggested_amount(shop, location, visits):
    if not visits:
        return None
    if location:
        best = max(
            visits,
            key=lambda visit: (visit.count + max(0.0, 1.0 - abs(visit.hour - location.hour) / 4.0) * 2.0, visit.count),
        )
        reason = f"Đã trả {best.count} lần quanh khung {best.hour}h tại {shop.name}."
    else:
        best = max(visits, key=lambda visit: visit.count)
        reason = f"Mức thường trả nhất tại {shop.name} ({best.count} lần)."
    return {"amount": best.amount, "source": "local_ranker", "reason": reason}


def describe_intent(state, intent, data, trace, amount_suggestion=None):
    shop, invoice = intent.shop, intent.invoice
    if not shop:
        return {
            "status": "needs_context", "prompt": intent.prompt,
            "candidates": [candidate.public() for candidate in intent.candidates], "trace": trace,
        }
    amounts = []
    visits = ()
    if invoice is None and data.get("history") is True and not state["historyCleared"]:
        visits = tuple(sorted(HISTORY[shop.id], key=lambda visit: visit.count, reverse=True))
        amounts = [{"amount": visit.amount, "count": visit.count} for visit in visits[:2]]
    position = data.get("location")
    location = LOCATIONS_BY_ID.get(position) if isinstance(position, str) else None
    suggested_amount = None
    if invoice is None and visits:
        if isinstance(amount_suggestion, dict) and amount_suggestion.get("status") == "suggested":
            suggested_amount = {
                "amount": amount_suggestion["amount"],
                "source": amount_suggestion["source"],
                "reason": amount_suggestion["reason"],
            }
        elif isinstance(amount_suggestion, dict) and amount_suggestion.get("status") == "ask":
            suggested_amount = None
        else:
            suggested_amount = local_suggested_amount(shop, location, visits[:2])
    note(trace, "merchant_profile", "Tra hồ sơ quầy",
         f"Người nhận đã đăng ký của {shop.name} là {mask(shop.payee)}.")
    if invoice:
        note(trace, "amount_source", "Lấy số tiền hóa đơn",
             f"{money(invoice['amount'])} từ hóa đơn {invoice['code']}.")
    else:
        note(trace, "amount_source", "Chuẩn bị lựa chọn số tiền",
             f"Có {len(amounts)} mức từng trả tại quầy." if amounts else "Để khách nhập số tiền lần mua này.")
        if suggested_amount:
            title = "Gemini đề xuất số tiền" if suggested_amount["source"] == "gemini" else "Đề xuất số tiền"
            note(trace, "suggest_amount", title,
                 f"Đề xuất {money(suggested_amount['amount'])} — {suggested_amount['reason']} Khách vẫn có thể sửa.")
        elif isinstance(amount_suggestion, dict) and amount_suggestion.get("status") == "ask":
            note(trace, "suggest_amount", "Gemini hỏi số tiền", amount_suggestion["reason"])
    return {
        "status": "identified", "merchant": shop.public(), "recipient": mask(shop.payee),
        "invoice": public_invoice(invoice) if invoice else None, "source": intent.source,
        "amounts": amounts, "suggestedAmount": suggested_amount, "trace": trace,
    }


def suggest(state, data, location_choice=None, amount_choice=None):
    trace = []
    intent = resolve_intent(state, data, trace, location_choice)
    state["draft"] = None
    return describe_intent(state, intent, data, trace, amount_choice)


def demo_payload(payee, amount=0, order="-"):
    kind = "STATIC" if order == "-" else "INVOICE"
    body = f"QDEMO1|{kind}|{payee}|{amount}|{order}"
    return f"{body}|{crc_hqx(body.encode('ascii'), 0xFFFF):04X}"


def trustflow_secret():
    return os.environ.get("TRUSTFLOW_HMAC_KEY", "").strip() or "demo-only-trustflow-signing-key"


def intent_message(intent):
    return "|".join(str(value) for value in (
        TRUSTFLOW_PREFIX, intent["id"], intent["merchantId"], intent["recipient"], intent["amount"],
        intent["currency"], intent["order"], intent["issuedAt"], intent["expiresAt"], intent["nonce"],
    ))


def sign_intent(intent):
    return hmac.new(trustflow_secret().encode(), intent_message(intent).encode(), sha256).hexdigest()


def valid_intent_signature(intent, signature):
    return bool(TRUSTFLOW_SIGNATURE.fullmatch(signature)) and hmac.compare_digest(sign_intent(intent), signature)


def parse_trustflow(raw):
    payload = raw.get("payload") if isinstance(raw, dict) else None
    if not isinstance(payload, str) or not payload.startswith(TRUSTFLOW_PREFIX + "|"):
        raise ValueError("Payment Intent QR chưa hợp lệ.")
    parts = payload.split("|")
    if len(parts) != 3 or not TRUSTFLOW_ID.fullmatch(parts[1]) or not TRUSTFLOW_SIGNATURE.fullmatch(parts[2]):
        raise ValueError("Cấu trúc Payment Intent QR chưa hợp lệ.")
    return DecodedTrustflow(parts[1], parts[2])


def agent_run_entry(agent, source, authority, status, summary, evidence_ids=()):
    return {
        "agent": agent, "source": source, "authority": authority, "status": status,
        "summary": summary, "evidenceIds": list(evidence_ids),
    }


def policy_result(decision, reason_codes):
    return {"version": TRUSTFLOW_POLICY_VERSION, "decision": decision, "reasonCodes": reason_codes}


def add_case_event(record, event_type, actor, message, now):
    record["events"].insert(0, {
        "id": str(uuid4()), "type": event_type, "actor": actor, "message": message, "at": now,
    })
    del record["events"][20:]
    record["updatedAt"] = now


def create_preview(state, shop, invoice, amount, intent_id=None):
    draft = {
        "id": str(uuid4()), "merchantId": shop.id, "recipient": shop.payee,
        "amount": amount, "amountSource": f"Hóa đơn {invoice['code']}" if invoice else "Khách chọn hoặc nhập",
        "order": invoice["code"] if invoice else None,
        "expiresAt": time_ns() // 1_000_000 + DRAFT_TTL_MS,
    }
    if intent_id:
        draft["intentId"] = intent_id
    state["draft"] = draft
    return draft


def decode_qr(raw):
    raw = raw if isinstance(raw, dict) else {}
    if raw.get("kind") == "undecodable":
        raise ValueError("Chưa đọc được QR trong ảnh. Hãy chụp lại hoặc dùng ảnh rõ hơn.")
    payload = raw.get("payload")
    if not isinstance(payload, str) or not payload.startswith("QDEMO1|"):
        raise ValueError("QR nằm ngoài định dạng thanh toán mô phỏng. Hãy kiểm tra lại mã tại quầy.")

    parts = payload.split("|")
    bad_structure = "Cấu trúc QR mô phỏng chưa hợp lệ."
    if len(payload) > 128 or len(parts) != 6 or not payload.isascii():
        raise ValueError(bad_structure)
    _, kind, recipient, value, order, checksum = parts
    if not (
        PAYEE_ID.fullmatch(recipient)
        and re.fullmatch(r"(0|[1-9][0-9]{0,7})", value)
        and re.fullmatch(r"[0-9A-F]{4}", checksum)
    ):
        raise ValueError(bad_structure)
    amount = int(value)
    static = kind == "STATIC" and amount == 0 and order == "-"
    invoice = kind == "INVOICE" and 0 < amount <= MAX_AMOUNT and order != "-" and ORDER_CODE.fullmatch(order)
    if not (static or invoice):
        raise ValueError(bad_structure)
    content = "|".join(parts[:-1])
    if crc_hqx(content.encode("ascii"), 0xFFFF) != int(checksum, 16):
        raise ValueError("Mã có lỗi kiểm tra toàn vẹn CRC. Hãy lấy lại QR tại quầy.")
    return DecodedQr(recipient, None if static else amount, None if static else order)


def field(label, expected, observed, status=None):
    return {
        "label": label, "expected": expected, "observed": observed,
        "status": status or ("match" if expected == observed else "mismatch"),
    }


def external_scan(raw):
    if not isinstance(raw, dict):
        return False
    payload = raw.get("payload")
    if isinstance(payload, str):
        return not payload.startswith(("QDEMO1|", TRUSTFLOW_PREFIX + "|"))
    return raw.get("kind") in ("unsupported", "undecodable")


def check_payment_intent(state, context, intent, qr, trace):
    now = time_ns() // 1_000_000
    agent_run = [agent_run_entry(
        "QR Forensics Agent", "QR DATA", "read-only", "passed",
        "Đọc được Payment Intent QR có chữ ký.", ("qr.intent",),
    )]
    payment_intent = next((item for item in state.get("paymentIntents", []) if item["id"] == qr.intent_id), None)
    case_record = next(
        (item for item in state.get("cases", []) if payment_intent and item["id"] == payment_intent.get("caseId")), None,
    )
    reasons = []
    if not payment_intent:
        reasons.append("INTENT_NOT_FOUND")
    if payment_intent and not case_record:
        reasons.append("CASE_NOT_FOUND")
    signature_valid = bool(payment_intent and valid_intent_signature(payment_intent, qr.signature))
    if payment_intent and not signature_valid:
        reasons.append("INTENT_SIGNATURE_INVALID")
    if payment_intent and payment_intent["status"] == "held":
        reasons.append("INTENT_HELD")
    elif payment_intent and payment_intent["status"] != "active":
        reasons.append("INTENT_NOT_ACTIVE")
    if case_record and case_record["status"] == "reviewed":
        reasons.append("CASE_REVIEWED_KEEP_HOLD")
    if payment_intent and payment_intent["expiresAt"] <= now:
        reasons.append("INTENT_EXPIRED")
    if not intent.invoice:
        reasons.append("INVOICE_REQUIRED")
    if payment_intent and intent.invoice and (
        payment_intent["merchantId"] != intent.shop.id
        or payment_intent["recipient"] != intent.shop.payee
        or payment_intent["order"] != intent.invoice["code"]
        or payment_intent["amount"] != intent.invoice["amount"]
        or payment_intent["currency"] != "704"
    ):
        reasons.append("INTENT_MISMATCH")

    summary = (
        "Payment Intent chưa đủ căn cứ để xác minh: " + ", ".join(reasons) + "."
        if reasons else "Merchant, người nhận, hóa đơn và số tiền đều khớp Payment Intent."
    )
    agent_run.append(agent_run_entry(
        "Payment Intent Agent", "TRUST REGISTRY", "read-only", "blocked" if reasons else "passed", summary,
        ("invoice", "merchant.profile", "payment-intent:" + qr.intent_id),
    ))
    decision = "HOLD" if reasons else "ALLOW"
    policy = policy_result(decision, reasons)
    agent_run.append(agent_run_entry(
        "Policy Guardian", "POLICY RULE", "can-hold-never-release", "held" if reasons else "passed",
        "Tạm dừng an toàn; AI không thể tự giải phóng giao dịch."
        if reasons else "Cho phép tạo bản xem trước; khách vẫn là người xác nhận.",
        tuple("rule:" + reason for reason in reasons),
    ))
    note(trace, "payment_intent", "Kiểm chứng Payment Intent", summary)
    note(trace, "policy_guardian", "Policy Guardian",
         "HOLD: không tạo bản xem trước; cần xác minh hoặc hành động của con người."
         if reasons else "ALLOW: đủ căn cứ để tạo bản xem trước, chưa có tiền nào được chuyển.")
    if case_record:
        reviewed_hold = case_record["status"] == "reviewed"
        already_settled = case_record["status"] == "settled"
        if "INTENT_MISMATCH" in reasons and intent.invoice and intent.invoice["code"] != case_record["order"]:
            case_record["attemptedOrder"] = intent.invoice["code"]
        if already_settled:
            add_case_event(
                case_record, "SETTLED_INTENT_REPLAY_BLOCKED", "Payment Orchestrator",
                "Payment Intent đã hoàn tất trước đó; không mở lại bản xem trước và giữ nguyên trạng thái đã settlement.", now,
            )
        else:
            case_record["policy"] = policy
            case_record["agentRun"] = agent_run
            if reviewed_hold:
                add_case_event(
                    case_record, "POST_REVIEW_RETRY_BLOCKED", "Payment Orchestrator",
                    "Payment Intent vẫn bị giữ theo quyết định TrustOps; không tạo bản xem trước mới.", now,
                )
            else:
                case_record["status"] = "held" if reasons else "allowed"
                add_case_event(
                    case_record, "PAYMENT_INTENT_HELD" if reasons else "PAYMENT_INTENT_ALLOWED",
                    "Payment Orchestrator",
                    "Policy Guardian giữ giao dịch trước khi tiền có thể đi."
                    if reasons else "Các specialist agents đồng thuận cho phép tạo bản xem trước.",
                    now,
                )

    fields = [field(
        "Payment Intent", f"Hóa đơn {intent.invoice['code']}" if intent.invoice else "Cần hóa đơn",
        f"Hóa đơn {payment_intent['order']}" if payment_intent else "Không tìm thấy",
        ("match" if payment_intent["order"] == intent.invoice["code"] else "mismatch")
        if payment_intent and intent.invoice else "pending",
    )]
    if payment_intent:
        fields.append(field(
            "Chữ ký QR", "Chữ ký HMAC hợp lệ", "Hợp lệ" if signature_valid else "Không hợp lệ",
            "match" if signature_valid else "mismatch",
        ))
    if payment_intent and intent.invoice:
        fields.extend((
            field("Người nhận", mask(intent.shop.payee), mask(payment_intent["recipient"]),
                  "match" if payment_intent["recipient"] == intent.shop.payee else "mismatch"),
            field("Số tiền", money(intent.invoice["amount"]), money(payment_intent["amount"]),
                  "match" if payment_intent["amount"] == intent.invoice["amount"] else "mismatch"),
        ))
    if reasons:
        return {
            **context, "status": "needs_review",
            "message": "Tạm dừng an toàn: " + ", ".join(reasons),
            "fields": fields, "policy": policy, "agentRun": agent_run,
            "case": public_case(case_record) if case_record else None, "trace": trace,
        }

    assert payment_intent is not None and intent.invoice is not None and case_record is not None
    draft = create_preview(state, intent.shop, intent.invoice, intent.invoice["amount"], payment_intent["id"])
    note(trace, "create_preview", "Soạn bản xác nhận",
         f"Gắn {money(draft['amount'])} với Payment Intent {payment_intent['id'][:8]}.")
    return {
        **context, "status": "match", "message": "Payment Intent đã được xác minh. Bạn có thể kiểm tra lại và xác nhận.",
        "fields": fields, "policy": policy, "agentRun": agent_run,
        "case": public_case(case_record),
        "preview": {**draft, "merchant": intent.shop.name, "recipient": mask(draft["recipient"])}, "trace": trace,
    }


def inspect_external(state, data, raw):
    trace, fields = [], []
    result = {"status": "needs_review", "trace": trace, "fields": fields}
    try:
        if raw.get("kind") == "undecodable":
            raise ValueError("Chưa đọc được QR trong ảnh. Hãy thử ảnh rõ hơn.")
        if raw.get("kind") == "unsupported" and not raw.get("payload"):
            raise ValueError("Chưa hỗ trợ định dạng QR này.")
        info = read_payment_qr(raw.get("payload"))
    except ValueError as error:
        note(trace, "parse_qr", "Đọc QR", str(error))
        return {**result, "message": str(error)}
    note(trace, "parse_qr", "Đọc QR", info["format"])
    result.update(paymentQr=info, message=REVIEW)
    invoice = find_invoice(state, normalize_order(data.get("order"))) if "amount" in info else None
    if invoice and info.get("amount") is not None:
        matches = info.get("currency") == "704" and Decimal(info["amount"]) == Decimal(invoice["amount"])
        if info.get("currency") == "704":
            try:
                observed = money(int(Decimal(info["amount"]))) if Decimal(info["amount"]) == int(Decimal(info["amount"])) else f"{info['amount']} ₫"
            except Exception:
                observed = info["amount"] + " (" + info["currency"] + ")"
        else:
            observed = info["amount"] + " (" + info["currency"] + ")"
        fields.append(field("Số tiền", money(invoice["amount"]), observed, "match" if matches else "mismatch"))
        if invoice["status"] != "open":
            fields.append(field("Trạng thái hóa đơn", "Chờ thanh toán", "Đã thanh toán trước đó", "mismatch"))
            note(trace, "compare_evidence", "Đối chiếu với hóa đơn thu ngân",
                 f"Hóa đơn {invoice['code']} đã được ghi nhận thanh toán trước đó.")
            result.update(status="mismatch", message=f"Hóa đơn {invoice['code']} đã được thanh toán trước đó. Không cần thanh toán lại.")
            return result
        note(trace, "compare_evidence", "Đối chiếu với hóa đơn thu ngân",
             f"Số tiền trong QR khớp hóa đơn {invoice['code']}." if matches
             else f"Phát hiện lệch số tiền: QR ghi {observed}, hóa đơn {invoice['code']} là {money(invoice['amount'])}.")
        if not matches:
            result.update(status="mismatch", message="Số tiền hoặc tiền tệ trong QR khác hóa đơn mô phỏng đã chọn.")
            return result
    note(trace, "request_review", "Chờ xác minh người nhận",
         "Hồ sơ demo chưa liên kết tài khoản ngân hàng hoặc ví MoMo thật nên agent không tạo bản xem trước.")
    return result


def check_qr(state, data, location_choice=None):
    raw = data.get("qr")
    state["draft"] = None
    if external_scan(raw):
        return inspect_external(state, data, raw)
    trace = []
    intent = resolve_intent(state, data, trace, location_choice)
    context = describe_intent(state, intent, data, trace)
    shop, invoice = intent.shop, intent.invoice
    if not shop:
        return context

    if isinstance(raw, dict) and raw.get("kind") == "registered":
        raw = {"payload": demo_payload(shop.payee)}
    payload = raw.get("payload") if isinstance(raw, dict) else None
    if isinstance(payload, str) and payload.startswith(TRUSTFLOW_PREFIX + "|"):
        try:
            trustflow = parse_trustflow(raw)
        except ValueError as error:
            message = str(error)
            note(trace, "parse_qr", "Đọc và kiểm tra QR", message)
            return {**context, "status": "needs_review", "message": message, "fields": []}
        note(trace, "parse_qr", "Đọc và kiểm tra QR", "Đọc được Payment Intent QR có chữ ký.")
        return check_payment_intent(state, context, intent, trustflow, trace)
    try:
        qr = decode_qr(raw)
    except ValueError as error:
        message = str(error)
        note(trace, "parse_qr", "Đọc và kiểm tra QR", message)
        return {**context, "status": "needs_review", "message": message, "fields": []}

    note(trace, "parse_qr", "Đọc và kiểm tra QR",
         "Đọc được QR hóa đơn, CRC hợp lệ." if qr.order else "Đọc được QR tĩnh, CRC hợp lệ.")
    recipient_status = "match" if shop.payee == qr.recipient else "mismatch"
    fields = [field("Người nhận", mask(shop.payee), mask(qr.recipient), recipient_status)]
    entered = data.get("amount")
    if invoice and qr.order:
        fields.append(field("Mã đơn", invoice["code"], qr.order))
        fields.append(field("Số tiền", money(invoice["amount"]), money(qr.amount)))
    elif invoice:
        fields.append(field("Số tiền", f"{money(invoice['amount'])} · Hóa đơn", "QR tĩnh", "info"))
    elif qr.order:
        fields.append(field("Mã đơn", "Chờ mã trên phiếu", qr.order, "pending"))
        fields.append(field("Số tiền", "Chờ tra hóa đơn", money(qr.amount), "pending"))
    elif entered not in (None, ""):
        entered = amount_value(entered)
        fields.append(field("Số tiền khách nhập", money(entered), "QR tĩnh", "info"))

    context["fields"] = fields
    mismatches = [row["label"].lower() for row in fields if row["status"] == "mismatch"]
    note(trace, "compare_evidence", "Đối chiếu với hồ sơ thu ngân",
         f"Phát hiện lệch {', '.join(mismatches)}." if mismatches else "Các trường có căn cứ đối chiếu đã khớp.")
    if mismatches:
        return {**context, "status": "mismatch", "message": f"Kiểm tra lại {' và '.join(mismatches)} với thu ngân."}
    if not invoice and qr.order:
        message = "Nhập mã in trên phiếu để agent lấy hóa đơn từ thu ngân."
        note(trace, "request_context", "Yêu cầu mã trên phiếu", message)
        return {**context, "status": "needs_review", "message": message}
    if not invoice and entered in (None, ""):
        message = "Chọn một mức từng trả hoặc nhập số tiền của lần mua này."
        note(trace, "request_amount", "Yêu cầu chọn số tiền", message)
        return {**context, "status": "needs_review", "message": message}

    amount = invoice["amount"] if invoice else entered
    draft = create_preview(state, shop, invoice, amount)
    note(trace, "create_preview", "Soạn bản xác nhận", f"Gắn {money(amount)} với {shop.name} và chờ khách duyệt.")
    return {
        **context, "status": "match", "message": "Bạn có thể kiểm tra lại thông tin và xác nhận.",
        "preview": {**draft, "merchant": shop.name, "recipient": mask(shop.payee)},
    }


def confirm(state, data):
    draft_id = data.get("draft")
    if data.get("confirmed") is not True or not isinstance(draft_id, str) or not SESSION_ID.fullmatch(draft_id):
        raise RequestError("Hãy xác nhận từ bản xem trước của giao dịch.")

    trace = []
    for receipt in state["ledger"]:
        if receipt["draftId"] == draft_id:
            note(trace, "record_once", "Trả lại giao dịch đã ghi", "Bản xác nhận đã được xử lý trước đó.")
            return {"receipt": receipt, "replayed": True, "trace": trace}

    draft = state["draft"]
    if not draft or draft["id"] != draft_id or draft["expiresAt"] <= time_ns() // 1_000_000:
        raise RequestError("Bản xem trước đã thay đổi hoặc hết hạn. Hãy kiểm tra lại QR.", 409)
    shop = SHOPS_BY_ID.get(draft["merchantId"])
    invoice = find_invoice(state, draft["order"]) if draft["order"] else None
    payment_intent = next(
        (item for item in state.get("paymentIntents", []) if item["id"] == draft.get("intentId")), None,
    ) if draft.get("intentId") else None
    case_record = next(
        (item for item in state.get("cases", []) if payment_intent and item["id"] == payment_intent.get("caseId")), None,
    )
    if not shop or shop.payee != draft["recipient"] or (
        draft["order"] and (
            not invoice or invoice["status"] != "open" or invoice["shop"] != shop.id
            or invoice["amount"] != draft["amount"]
        )
    ):
        raise RequestError("Thông tin thu ngân đã thay đổi. Hãy kiểm tra lại giao dịch.", 409)
    if draft.get("intentId") and (
        not payment_intent or not case_record or payment_intent["status"] != "active"
        or payment_intent["expiresAt"] <= time_ns() // 1_000_000
    ):
        raise RequestError("Payment Intent đã hết hạn hoặc đã được dùng. Hãy quét lại QR.", 409)
    if len(state["ledger"]) >= 100:
        raise RequestError("Sổ demo đã đầy. Mở phiên demo mới để tiếp tục.", 409)

    receipt = {
        "id": f"DQ-{uuid4().hex[:8].upper()}", "draftId": draft_id, "merchant": shop.name,
        "merchantId": shop.id, "recipient": mask(shop.payee), "amount": draft["amount"],
        "order": draft["order"], "intentId": draft.get("intentId"),
        "caseId": case_record["id"] if case_record else None,
        "createdAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    }
    if invoice:
        invoice["status"] = "paid"
    if payment_intent:
        payment_intent["status"] = "consumed"
    if case_record:
        now = time_ns() // 1_000_000
        case_record["status"] = "settled"
        add_case_event(case_record, "SETTLEMENT_CONFIRMED", "Merchant Trust Terminal",
                       "Settlement event đã được ghi; merchant có thể hoàn tất đơn mô phỏng.", now)
    state["ledger"].insert(0, receipt)
    state["draft"] = None
    note(trace, "record_once", "Ghi giao dịch mô phỏng",
         f"Đã ghi {receipt['id']} với số tiền {money(receipt['amount'])}.")
    return {"receipt": receipt, "replayed": False, "trace": trace}


def create_invoice(state, data):
    merchant = data.get("merchant")
    shop = SHOPS_BY_ID.get(merchant) if isinstance(merchant, str) else None
    if not shop:
        raise RequestError("Chọn quầy trước khi tạo hóa đơn.")
    if len(state["invoices"]) >= 100:
        raise RequestError("Phiên demo đã có 100 hóa đơn.", 409)
    amount = amount_value(data.get("amount"))
    code = f"D-{uuid4().hex[:8].upper()}"
    while find_invoice(state, code):
        code = f"D-{uuid4().hex[:8].upper()}"
    invoice = {"code": code, "shop": shop.id, "amount": amount, "status": "open"}
    state["invoices"].append(invoice)
    return {"invoice": public_invoice(invoice), "payload": demo_payload(shop.payee, amount, code)}


def create_payment_intent(state, data, *, allow_supersede_held=False, parent_case_id=None):
    code = normalize_order(data.get("order"))
    if not code:
        raise RequestError("Nhập mã hóa đơn để phát hành Payment Intent.")
    invoice = find_invoice(state, code)
    if not invoice or invoice["status"] != "open":
        raise RequestError(
            f"Hóa đơn {code} đã được thanh toán trong phiên này. Bấm Phiên demo mới để chạy lại kịch bản."
            if invoice else f"Không tìm thấy hóa đơn {code}.",
            409,
        )
    shop = SHOPS_BY_ID.get(invoice["shop"])
    if not shop:
        raise RequestError("Không tìm thấy hồ sơ quầy.", 409)
    intents = state.setdefault("paymentIntents", [])
    cases = state.setdefault("cases", [])
    now = time_ns() // 1_000_000
    blocking = ("active",) if allow_supersede_held else ("active", "held")
    active = next((item for item in intents
                   if item["order"] == invoice["code"] and item["status"] in blocking and item["expiresAt"] > now), None)
    if active:
        raise RequestError("Payment Intent đang còn hiệu lực cho hóa đơn này. Hãy dùng QR đã phát hành.", 409)
    if len(intents) >= 100:
        raise RequestError("Phiên demo đã có 100 Payment Intent.", 409)
    if len(cases) >= 100:
        raise RequestError("Phiên demo đã có 100 case TrustFlow.", 409)
    intent = {
        "id": str(uuid4()), "merchantId": shop.id, "recipient": shop.payee,
        "amount": invoice["amount"], "currency": "704", "order": invoice["code"],
        "issuedAt": now, "expiresAt": now + TRUSTFLOW_TTL_MS,
        "nonce": str(uuid4()), "status": "active",
    }
    case_record = {
        "id": f"TF-{uuid4().hex[:8].upper()}", "intentId": intent["id"],
        "merchantId": shop.id, "order": invoice["code"], "status": "issued",
        "policy": None, "agentRun": [], "events": [], "remediation": None,
        "createdAt": now, "updatedAt": now,
    }
    intent["caseId"] = case_record["id"]
    intent["signature"] = sign_intent(intent)
    intents.append(intent)
    actor = "TrustOps remediation (user confirmed)" if parent_case_id else "Merchant Trust Terminal"
    msg = (
        f"Phát hành Payment Intent mới cho hóa đơn {invoice['code']} sau khi người dùng xác nhận thay thế mã lỗi từ {parent_case_id}."
        if parent_case_id else f"Merchant phát hành Payment Intent có hạn dùng cho hóa đơn {invoice['code']}."
    )
    add_case_event(case_record, "INTENT_ISSUED", actor, msg, now)
    cases.insert(0, case_record)
    return {
        "intent": public_payment_intent(intent),
        "case": public_case(case_record),
        "payload": f"{TRUSTFLOW_PREFIX}|{intent['id']}|{intent['signature']}",
        "title": f"Payment Intent {invoice['code']}",
    }


def allowed_remediation_options(state, record, now):
    invoice = find_invoice(state, record["order"])
    has_open_invoice = bool(invoice and invoice["status"] == "open")
    has_replacement_active = any(
        item["order"] == record["order"] and item["id"] != record["intentId"]
        and item["status"] == "active" and item["expiresAt"] > now
        for item in state.get("paymentIntents", [])
    )
    resolution = (record.get("remediation") or {}).get("resolution") or {}
    options = []
    if has_open_invoice and not has_replacement_active and resolution.get("action") != "reissue_intent":
        options.append({
            "id": "reissue_intent",
            "label": f"Khóa mã lỗi & phát hành QR mới cho {record['order']}",
            "description": "Giữ khóa vĩnh viễn mã QR hiện tại và tạo Payment Intent mới có chữ ký, nonce mới cho hóa đơn đang mở.",
        })
    options.append({
        "id": "recheck_slip",
        "label": "Hỏi khách đối chiếu lại phiếu trên màn Thanh toán",
        "description": "Giữ trạng thái chặn với mã hiện tại và hướng dẫn khách kiểm tra lại mã đơn in trên phiếu trước khi quét lại.",
    })
    options.append({
        "id": "keep_hold",
        "label": "Giữ nguyên Safety Hold & kết thúc rà soát",
        "description": "Ghi nhận giữ nguyên Safety Hold trên hồ sơ TrustOps; không giải phóng giao dịch và không phát hành mã mới.",
    })
    return options


def local_remediation_advice(record, options, gemini_unavailable=False):
    reasons = (record.get("policy") or {}).get("reasonCodes") or []
    shop = SHOPS_BY_ID.get(record["merchantId"])
    shop_name = shop.name if shop else record["merchantId"]
    ids = [item["id"] for item in options]
    pick = lambda preferred: preferred if preferred in ids else ids[0]

    diagnosis = f"Hồ sơ {record['id']} cho hóa đơn {record['order']} ({shop_name}) đang tạm dừng để chờ xác minh thêm."
    proposed_fix = "Giữ trạng thái Safety Hold với mã QR hiện tại, đối chiếu lại phiếu thu ngân và chỉ đi tiếp khi có mã QR hợp lệ mới."
    follow_up_question = f"Bạn xác nhận muốn xử lý hồ sơ {record['id']} theo phương án nào dưới đây?"
    recommended_action = pick("keep_hold")

    if "INTENT_SIGNATURE_INVALID" in reasons:
        diagnosis = f"Chữ ký HMAC trên mã QR không khớp với bản ghi đã phát hành cho hóa đơn {record['order']} (có thể mã bị lỗi sao chép/in ấn hoặc bị chỉnh sửa)."
        if "reissue_intent" in ids:
            proposed_fix = f"Giữ khóa vĩnh viễn mã QR bị lệch chữ ký này, kiểm tra quầy {shop_name} và phát hành một Payment Intent mới cho hóa đơn {record['order']}."
            follow_up_question = f"Bạn đã kiểm tra tại quầy {shop_name} chưa? Bạn muốn khóa mã lỗi và phát hành QR mới cho hóa đơn {record['order']}, hay giữ nguyên Safety Hold?"
        else:
            proposed_fix = f"Giữ nguyên Safety Hold để khóa mã QR lệch chữ ký và kiểm tra lại mã trưng bày tại quầy {shop_name}."
            follow_up_question = f"Bạn xác nhận giữ nguyên Safety Hold cho hồ sơ {record['id']} và kiểm tra lại mã QR tại quầy chứ?"
        recommended_action = pick("reissue_intent")
    elif "INTENT_MISMATCH" in reasons:
        attempted = record.get("attemptedOrder")
        slip_note = f"phiếu {attempted}" if attempted and attempted != record["order"] else "một phiếu/quầy khác"
        diagnosis = f"Mã QR đã ký thuộc hóa đơn {record['order']} nhưng đang được quét cùng {slip_note} nên dữ liệu không khớp."
        proposed_fix = f"Giữ chặn lượt quét lệch hiện tại, đề nghị khách kiểm tra lại mã in trên {slip_note} rồi đối chiếu đúng QR tương ứng với hóa đơn của khách."
        follow_up_question = f"Bạn muốn hướng dẫn khách đối chiếu lại {slip_note} ở màn Thanh toán, giữ nguyên Safety Hold, hay phát hành lại QR mới cho hóa đơn {record['order']}?"
        recommended_action = pick("recheck_slip")
    elif "INTENT_EXPIRED" in reasons:
        diagnosis = f"Payment Intent cho hóa đơn {record['order']} đã quá thời hạn hiệu lực 5 phút nên không thể mở bản xem trước."
        if "reissue_intent" in ids:
            proposed_fix = f"Giữ đóng mã hết hạn và phát hành một Payment Intent mới cho hóa đơn {record['order']} để khách quét lại."
            follow_up_question = f"Khách vẫn đang chờ thanh toán hóa đơn {record['order']} chứ? Bạn có muốn phát hành Payment Intent mới không?"
        else:
            proposed_fix = f"Giữ đóng mã hết hạn và kiểm tra trạng thái hóa đơn {record['order']} tại quầy thu ngân."
            follow_up_question = "Bạn xác nhận giữ đóng hồ sơ hết hạn này chứ?"
        recommended_action = pick("reissue_intent")
    elif "CASE_REVIEWED_KEEP_HOLD" in reasons or "INTENT_HELD" in reasons:
        diagnosis = f"Mã QR của hóa đơn {record['order']} đã bị khóa ở trạng thái Safety Hold nên mọi lượt quét lại đều tiếp tục bị chặn."
        if "reissue_intent" in ids:
            proposed_fix = f"Không mở khóa lại mã QR cũ; nếu khách cần thanh toán hóa đơn {record['order']}, hãy phát hành một Payment Intent hoàn toàn mới."
            follow_up_question = f"Bạn muốn phát hành một Payment Intent mới cho hóa đơn {record['order']} (giữ khóa mã cũ), hay vẫn giữ nguyên trạng thái đóng?"
        else:
            proposed_fix = "Giữ nguyên trạng thái chặn cho mã QR cũ và ghi nhận kết thúc rà soát."
            follow_up_question = f"Bạn xác nhận giữ nguyên Safety Hold cho hồ sơ {record['id']} chứ?"
        recommended_action = pick("keep_hold")

    return {
        "source": "local_advisor",
        "authority": "advisory-only",
        "geminiFallback": gemini_unavailable,
        "diagnosis": diagnosis,
        "proposedFix": proposed_fix,
        "followUpQuestion": follow_up_question,
        "recommendedAction": recommended_action,
        "options": options,
    }


def allowed_checkout_fix_options(state, data):
    scenario_id = data.get("scenarioId")
    scenario_obj = next((item for item in SCENARIOS if item["id"] == scenario_id), None)
    order_code = normalize_order(data.get("order"))
    open_invoice = find_invoice(state, order_code) if order_code else None
    if open_invoice and open_invoice["status"] != "open":
        open_invoice = None
    expected_code = normalize_order(scenario_obj.get("expectedOrder")) if scenario_obj else ""
    open_expected = find_invoice(state, expected_code) if expected_code else None
    if open_expected and open_expected["status"] != "open":
        open_expected = None
    policy = data.get("policy") if isinstance(data.get("policy"), dict) else {}
    has_hold_case = bool(policy.get("decision") == "HOLD" and data.get("hasCase"))
    fields = data.get("fields") if isinstance(data.get("fields"), list) else []
    has_pending_invoice = any(
        isinstance(item, dict) and item.get("status") == "pending"
        and re.search(r"mã đơn|số tiền", str(item.get("label") or ""), re.IGNORECASE)
        for item in fields
    )
    message = str(data.get("message") or "")
    missing_amount = bool(re.search(r"chọn một mức từng trả|nhập số tiền", message, re.IGNORECASE))
    payment_qr = data.get("paymentQr") if isinstance(data.get("paymentQr"), dict) else None
    is_external_review = bool(payment_qr and data.get("status") == "needs_review")
    is_external_unsupported = not payment_qr and bool(re.search(r"ngoài định dạng|chưa hỗ trợ|liên kết", message, re.IGNORECASE))

    options = []
    if has_hold_case:
        options.append({
            "id": "open_trustops",
            "label": "Mở hồ sơ TrustOps để xem AI chẩn đoán & xử lý HOLD",
            "description": "Chuyển sang màn TrustOps để xem Agent Run, dấu vết sự kiện và xác nhận khóa mã lỗi hoặc cấp QR mới.",
        })
    if not order_code and open_expected and (has_pending_invoice or scenario_id == "missing-slip"):
        options.append({
            "id": "lookup_slip",
            "label": f"Tra mã phiếu {open_expected['code']} & kiểm tra lại QR",
            "description": f"Lấy số tiền độc lập từ hóa đơn thu ngân {open_expected['code']} ({money(open_expected['amount'])}) rồi đối chiếu lại QR.",
            "order": open_expected["code"],
        })
    if open_invoice and not has_hold_case and (
        data.get("status") == "mismatch" or bool(re.search(r"CRC|liên kết|định dạng|chưa hỗ trợ", message, re.IGNORECASE))
    ):
        options.append({
            "id": "switch_invoice_qr",
            "label": f"Đổi sang QR hóa đơn hợp lệ ({open_invoice['code']}) & kiểm tra lại",
            "description": f"Bỏ mã QR bị lỗi/lệch hiện tại và lấy đúng QR hóa đơn {open_invoice['code']} ({money(open_invoice['amount'])}) từ thu ngân để đối chiếu lại.",
            "order": open_invoice["code"],
        })
    if missing_amount:
        options.append({
            "id": "enter_amount",
            "label": "Quay lại chọn mức gợi ý hoặc nhập số tiền",
            "description": "Mở lại bước 1 và đặt con trỏ vào ô số tiền để chọn mức tham khảo hoặc nhập số tiền cần trả.",
        })
    if is_external_review or is_external_unsupported:
        options.append({
            "id": "verify_external",
            "label": "Tạm dừng & tự đối chiếu trên ứng dụng ngân hàng/MoMo",
            "description": "Không mở bản xem trước trong bản demo; ghi nhận tạm dừng để bạn kiểm tra trực tiếp chủ tài khoản với thu ngân.",
        })
    options.append({
        "id": "edit_payment",
        "label": "Quay lại bước 1 để chỉnh quầy, phiếu hoặc quét QR khác",
        "description": "Quay về màn hình nhập thông tin để chọn lại quầy, sửa mã phiếu hoặc quét một mã QR khác.",
    })
    return options


def local_checkout_fix_advice(data, options, gemini_unavailable=False):
    ids = [item["id"] for item in options]
    pick = lambda preferred: preferred if preferred in ids else ids[0]
    order_code = normalize_order(data.get("order"))
    fields = data.get("fields") if isinstance(data.get("fields"), list) else []
    mismatch_labels = [str(item.get("label") or "") for item in fields if isinstance(item, dict) and item.get("status") == "mismatch"]
    message = str(data.get("message") or "")
    policy = data.get("policy") if isinstance(data.get("policy"), dict) else {}
    reasons = policy.get("reasonCodes") if isinstance(policy.get("reasonCodes"), list) else []
    payment_qr = data.get("paymentQr") if isinstance(data.get("paymentQr"), dict) else None

    diagnosis = message or "Thông tin đọc từ mã QR hiện chưa đủ căn cứ khớp với hồ sơ quầy hoặc hóa đơn."
    proposed_fix = "Tạm dừng trước khi xác nhận, đối chiếu lại phiếu thu ngân và quét lại mã QR hợp lệ tại quầy."
    follow_up_question = "Bạn muốn áp dụng phương án xử lý nào dưới đây để tiếp tục an toàn?"
    recommended_action = pick("edit_payment")

    if policy.get("decision") == "HOLD":
        if "INTENT_SIGNATURE_INVALID" in reasons:
            diagnosis = "Chữ ký HMAC trên Payment Intent QR không khớp bản ghi đã phát hành."
        elif "INTENT_MISMATCH" in reasons:
            diagnosis = "Payment Intent QR thuộc một hóa đơn khác với phiếu bạn đang thanh toán."
        else:
            diagnosis = "Yêu cầu thanh toán có chữ ký đang ở trạng thái tạm giữ an toàn (HOLD)."
        proposed_fix = "Không tiếp tục xác nhận trên mã này; mở hồ sơ TrustOps để rà soát lỗi, khóa mã cũ và cấp mã mới nếu cần."
        follow_up_question = "Bạn có muốn mở hồ sơ TrustOps ngay để xem đề xuất xử lý chi tiết cho trường hợp tạm giữ này không?"
        recommended_action = pick("open_trustops")
    elif "lookup_slip" in ids:
        slip_opt = next(item for item in options if item["id"] == "lookup_slip")
        diagnosis = "Mã QR chứa thông tin hóa đơn nhưng phiên hiện tại chưa có phiếu thu ngân để đối chiếu độc lập."
        proposed_fix = f"Tra mã phiếu {slip_opt['order']} từ thu ngân để lấy số tiền gốc rồi kiểm tra lại mã QR."
        follow_up_question = f"Bạn có đang cầm phiếu {slip_opt['order']} không? Bạn muốn agent tra mã phiếu {slip_opt['order']} và đối chiếu lại ngay chứ?"
        recommended_action = "lookup_slip"
    elif payment_qr and data.get("status") == "mismatch":
        fmt = payment_qr.get("format") or "QR thanh toán"
        diagnosis = f"Mã {fmt} ghi số tiền lệch với hóa đơn {order_code or 'đã chọn'} nên hệ thống đã dừng trước bước xác nhận."
        if "switch_invoice_qr" in ids:
            proposed_fix = f"Không trả theo mã {fmt} bị lệch giá; lấy đúng QR hóa đơn {order_code} từ thu ngân để đối chiếu lại."
            follow_up_question = f"Bạn muốn bỏ mã {fmt} lệch giá và đổi sang QR hóa đơn hợp lệ ({order_code}) để kiểm tra lại không?"
        else:
            proposed_fix = "Không xác nhận giao dịch lệch giá; đối chiếu lại số tiền hóa đơn với thu ngân trước khi quét lại."
            follow_up_question = "Bạn muốn quay lại bước 1 để đối chiếu lại hóa đơn và quét mã khác không?"
        recommended_action = pick("switch_invoice_qr")
    elif payment_qr and data.get("status") == "needs_review":
        fmt = payment_qr.get("format") or "QR thanh toán"
        diagnosis = f"Đã đọc được {fmt}, nhưng hồ sơ demo chưa liên kết tài khoản ngân hàng/MoMo thật để khẳng định chủ tài khoản."
        proposed_fix = "Tạm dừng tạo bản xem trước; kiểm tra trực tiếp tên chủ tài khoản nhận tiền với thu ngân trong ứng dụng ngân hàng hoặc MoMo."
        follow_up_question = "Bạn muốn ghi nhận tạm dừng để tự đối chiếu trên ứng dụng thanh toán, hay quay lại bước 1 dùng QR hóa đơn của quầy?"
        recommended_action = pick("verify_external")
    elif re.search(r"CRC", message, re.IGNORECASE):
        diagnosis = "Chuỗi mã QR không vượt qua kiểm tra toàn vẹn CRC nên nội dung mã có thể đã bị hỏng hoặc in sai."
        if "switch_invoice_qr" in ids:
            proposed_fix = f"Bỏ mã QR bị lỗi CRC và lấy lại QR hóa đơn hợp lệ ({order_code}) trực tiếp từ thu ngân để quét lại."
            follow_up_question = f"Bạn muốn đổi sang QR hóa đơn hợp lệ ({order_code}) từ thu ngân và kiểm tra lại ngay không?"
        else:
            proposed_fix = "Bỏ mã bị lỗi CRC và yêu cầu thu ngân hiển thị lại mã QR mới."
            follow_up_question = "Bạn muốn quay lại bước 1 để quét một mã QR khác không?"
        recommended_action = pick("switch_invoice_qr")
    elif re.search(r"ngoài định dạng|chưa hỗ trợ|liên kết", message, re.IGNORECASE):
        diagnosis = "Mã QR chứa liên kết ngoài hoặc định dạng không thuộc kênh thanh toán được hỗ trợ trong bản demo."
        if "switch_invoice_qr" in ids:
            proposed_fix = f"Không truy cập liên kết lạ; đổi sang QR hóa đơn hợp lệ ({order_code}) do thu ngân cung cấp để đối chiếu lại."
            follow_up_question = f"Bạn muốn bỏ mã chứa liên kết ngoài và đổi sang QR hóa đơn hợp lệ ({order_code}) để kiểm tra lại không?"
        else:
            proposed_fix = "Không mở đường dẫn ngoài; kiểm tra lại mã QR chính thức tại quầy thu ngân."
            follow_up_question = "Bạn muốn ghi nhận tạm dừng hay quay lại bước 1 để quét mã khác?"
        recommended_action = pick("switch_invoice_qr")
    elif data.get("status") == "mismatch" and mismatch_labels:
        diff_text = ", ".join(mismatch_labels).lower()
        diagnosis = f"Phát hiện sai lệch ở mục {diff_text} giữa dữ liệu đọc từ QR và hồ sơ/hóa đơn {order_code or 'của quầy'}."
        if "switch_invoice_qr" in ids:
            proposed_fix = f"Không bấm xác nhận với mã bị lệch {diff_text}; đổi sang QR hóa đơn hợp lệ ({order_code}) từ thu ngân và đối chiếu lại từng dòng."
            follow_up_question = f"Bạn muốn đổi sang QR hóa đơn hợp lệ ({order_code}) để đối chiếu lại thay cho mã bị lệch {diff_text} này không?"
        else:
            proposed_fix = f"Không xác nhận giao dịch bị lệch {diff_text}; kiểm tra lại với thu ngân và quét đúng mã của đơn."
            follow_up_question = "Bạn muốn quay lại bước 1 để kiểm tra lại quầy, phiếu hoặc quét mã khác không?"
        recommended_action = pick("switch_invoice_qr")
    elif "enter_amount" in ids:
        diagnosis = "Quầy dùng QR tĩnh chưa ghi sẵn số tiền và chưa có mức tiền bạn chọn cho lần mua này."
        proposed_fix = "Quay lại bước 1 để chọn mức từng trả được gợi ý hoặc nhập đúng số tiền của lần mua này."
        follow_up_question = "Bạn có muốn quay lại ô số tiền để nhập hoặc chọn mức đề xuất rồi kiểm tra lại QR không?"
        recommended_action = "enter_amount"

    return {
        "source": "local_advisor",
        "authority": "advisory-only",
        "geminiFallback": gemini_unavailable,
        "diagnosis": diagnosis,
        "proposedFix": proposed_fix,
        "followUpQuestion": follow_up_question,
        "recommendedAction": recommended_action,
        "options": options,
    }


def advise_checkout_fix(state, data, *, checkout_fix_outcome=None):
    if data.get("status") not in ("mismatch", "needs_review"):
        raise RequestError("Chỉ kết quả bị lệch hoặc cần xác minh mới cần đề xuất xử lý.", 409)
    options = (checkout_fix_outcome or {}).get("options") or allowed_checkout_fix_options(state, data)
    if checkout_fix_outcome and checkout_fix_outcome.get("advice"):
        advice = {**checkout_fix_outcome["advice"], "options": options}
    else:
        gemini_unavailable = bool(checkout_fix_outcome and checkout_fix_outcome.get("mode") == "gemini_unavailable")
        advice = local_checkout_fix_advice(data, options, gemini_unavailable)
    if not any(item["id"] == advice["recommendedAction"] for item in options):
        advice["recommendedAction"] = options[0]["id"] if options else "edit_payment"
    return {"advice": advice}


def advise_held_case(state, data, *, remediation_outcome=None):
    case_id = data.get("caseId")
    if not isinstance(case_id, str) or not TRUSTFLOW_CASE_ID.fullmatch(case_id):
        raise RequestError("Mã case TrustFlow chưa hợp lệ.")
    record = next((item for item in state.get("cases", []) if item["id"] == case_id), None)
    if not record:
        raise RequestError("Không tìm thấy case TrustFlow.", 404)
    if record["status"] not in ("held", "reviewed") and (record.get("policy") or {}).get("decision") != "HOLD":
        raise RequestError("Chỉ case đang tạm giữ hoặc cần rà soát mới cần đề xuất xử lý lỗi.", 409)
    now = time_ns() // 1_000_000
    options = allowed_remediation_options(state, record, now)
    if remediation_outcome and remediation_outcome.get("advice"):
        base_advice = {**remediation_outcome["advice"], "options": options}
    else:
        gemini_unavailable = bool(remediation_outcome and remediation_outcome.get("mode") == "gemini_unavailable")
        base_advice = local_remediation_advice(record, options, gemini_unavailable)
    if not any(item["id"] == base_advice["recommendedAction"] for item in options):
        base_advice["recommendedAction"] = options[0]["id"] if options else "keep_hold"
    prev = record.get("remediation") or {}
    prev_resolution = prev.get("resolution")
    prev_source = prev.get("source")
    record["remediation"] = {
        **base_advice,
        "generatedAt": now,
        "resolution": prev_resolution,
    }
    if prev_source != base_advice["source"]:
        actor = "TrustOps AI Advisor (Gemini)" if base_advice["source"] == "gemini" else "TrustOps AI Advisor (Local)"
        add_case_event(
            record, "AI_REMEDIATION_PROPOSED", actor,
            f"Đề xuất hướng xử lý (chỉ tư vấn, chờ người dùng xác nhận): {base_advice['proposedFix']}", now,
        )
    return {"case": public_case(record), "remediation": record["remediation"]}


def remediate_held_case(state, data):
    case_id = data.get("caseId")
    action = data.get("action")
    if not isinstance(case_id, str) or not TRUSTFLOW_CASE_ID.fullmatch(case_id):
        raise RequestError("Mã case TrustFlow chưa hợp lệ.")
    if action not in ("keep_hold", "reissue_intent", "recheck_slip"):
        raise RequestError("Phương án xử lý không hợp lệ. Không tác nhân nào được phép tự giải phóng giao dịch.")
    record = next((item for item in state.get("cases", []) if item["id"] == case_id), None)
    if not record:
        raise RequestError("Không tìm thấy case TrustFlow.", 404)
    if record["status"] not in ("held", "reviewed") and (record.get("policy") or {}).get("decision") != "HOLD":
        raise RequestError("Chỉ case đang tạm giữ hoặc đã rà soát mới có thể xác nhận xử lý.", 409)
    raw_note = data.get("note")
    note_text = re.sub(r"\s+", " ", raw_note).strip()[:200] if isinstance(raw_note, str) else ""
    now = time_ns() // 1_000_000
    payment_intent = next((item for item in state.get("paymentIntents", []) if item["id"] == record["intentId"]), None)
    if payment_intent and payment_intent["status"] == "active":
        payment_intent["status"] = "held"
    was_held = record["status"] == "held"
    record["status"] = "reviewed"

    if not record.get("remediation"):
        options = allowed_remediation_options(state, record, now)
        record["remediation"] = {**local_remediation_advice(record, options, False), "generatedAt": now, "resolution": None}

    new_intent = None
    open_checkout_order = None
    label = "Giữ nguyên Safety Hold"
    suffix = f" Ghi chú: {note_text}" if note_text else ""

    if action == "keep_hold":
        label = "Giữ nguyên Safety Hold & kết thúc rà soát"
        add_case_event(
            record, "HOLD_REVIEWED" if was_held else "REMEDIATION_CONFIRMED", "TrustOps reviewer",
            f"Người dùng xác nhận giữ Safety Hold; không có giao dịch nào được giải phóng.{suffix}", now,
        )
    elif action == "recheck_slip":
        slip_order = record.get("attemptedOrder") or record["order"]
        label = f"Yêu cầu khách kiểm tra lại mã trên phiếu ({slip_order})"
        open_checkout_order = slip_order
        if was_held:
            add_case_event(
                record, "HOLD_REVIEWED", "TrustOps reviewer",
                "Giữ Safety Hold cho mã QR hiện tại trước khi hướng dẫn khách đối chiếu lại phiếu.", now,
            )
        add_case_event(
            record, "REMEDIATION_CONFIRMED", "TrustOps reviewer",
            f"Người dùng xác nhận phương án hướng dẫn khách kiểm tra lại mã đơn trên phiếu ({slip_order}).{suffix}", now,
        )
    elif action == "reissue_intent":
        label = f"Khóa mã lỗi & phát hành Payment Intent mới cho {record['order']}"
        if ((record.get("remediation") or {}).get("resolution") or {}).get("action") == "reissue_intent":
            raise RequestError("Case này đã phát hành Payment Intent thay thế trước đó.", 409)
        if was_held:
            add_case_event(
                record, "HOLD_REVIEWED", "TrustOps reviewer",
                "Giữ khóa vĩnh viễn mã QR lỗi theo xác nhận của người dùng trước khi cấp mã mới.", now,
            )
        new_intent = create_payment_intent(
            state, {"order": record["order"]}, allow_supersede_held=True, parent_case_id=record["id"],
        )
        add_case_event(
            record, "REMEDIATION_REISSUED", "TrustOps reviewer",
            f"Người dùng xác nhận phát hành Payment Intent mới ({new_intent['case']['id']}) cho hóa đơn {record['order']}; mã QR cũ vẫn bị khóa.{suffix}", now,
        )

    record["remediation"] = {
        **record["remediation"],
        "options": allowed_remediation_options(state, record, now),
        "resolution": {
            "action": action,
            "label": label,
            "note": note_text or None,
            "resolvedAt": now,
            "newCaseId": new_intent["case"]["id"] if new_intent else None,
            "newIntentId": new_intent["intent"]["id"] if new_intent else None,
        },
    }
    return {
        "case": public_case(record),
        "remediation": record["remediation"],
        "newIntent": new_intent,
        "openCheckoutOrder": open_checkout_order,
    }


def review_held_case(state, data):
    case_id = data.get("caseId")
    if not isinstance(case_id, str) or not TRUSTFLOW_CASE_ID.fullmatch(case_id) or data.get("decision") != "keep_hold":
        raise RequestError("Quyết định TrustOps chưa hợp lệ.")
    record = next((item for item in state.get("cases", []) if item["id"] == case_id), None)
    if not record:
        raise RequestError("Không tìm thấy case TrustFlow.", 404)
    if record["status"] != "held":
        raise RequestError("Chỉ case đang hold mới có thể được TrustOps duyệt.", 409)
    now = time_ns() // 1_000_000
    payment_intent = next((item for item in state.get("paymentIntents", []) if item["id"] == record["intentId"]), None)
    if payment_intent and payment_intent["status"] == "active":
        payment_intent["status"] = "held"
    record["status"] = "reviewed"
    add_case_event(record, "HOLD_REVIEWED", "TrustOps reviewer",
                   "Người duyệt giữ Safety Hold. Không có giao dịch nào được giải phóng.", now)
    return {"case": public_case(record)}


def clear_history(state, _data):
    state["historyCleared"] = True
    state["draft"] = None
    return {"historyCleared": True}


def sample_qr(state, kind, merchant, order):
    if kind == "unsupported":
        return {"payload": "https://example.invalid/qr-demo", "title": "QR liên kết minh họa"}
    if kind == "registered":
        shop = SHOPS_BY_ID.get(merchant)
        if not shop:
            raise RequestError("Chọn quầy để lấy mã đã đăng ký.")
        return {"payload": demo_payload(shop.payee), "title": f"QR của {shop.name}"}

    titles = {"invoice": "QR hóa đơn", "wrong-payee": "QR lệch người nhận mẫu",
              "wrong-amount": "QR lệch số tiền mẫu", "bad-crc": "QR lỗi CRC mẫu"}
    if kind not in titles:
        raise RequestError("Không tìm thấy loại mã QR mẫu này.")
    code = normalize_order(order)
    invoice = find_invoice(state, code)
    if not invoice:
        raise RequestError("Nhập mã đơn hợp lệ để lấy QR mẫu.")
    shop = SHOPS_BY_ID[invoice["shop"]]
    payee = "DEMO-PAYEE-9007" if kind == "wrong-payee" else shop.payee
    amount = invoice["amount"]
    if kind == "wrong-amount":
        amount = 49000 if amount == 35000 else 35000
    payload = demo_payload(payee, amount, code)
    if kind == "bad-crc":
        payload = payload[:-1] + ("B" if payload.endswith("A") else "A")
    title = f"{titles[kind]} {code}" if kind == "invoice" else titles[kind]
    return {"payload": payload, "title": title}
