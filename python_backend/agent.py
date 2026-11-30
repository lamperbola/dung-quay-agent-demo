"""Rank nearby counters and verify simulated payments against trusted records."""

from binascii import crc_hqx
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from math import exp, hypot
import re
from time import time_ns
from uuid import uuid4

from .demo_data import HISTORY, LOCATIONS_BY_ID, SHOPS, SHOPS_BY_ID, Shop, public_invoice
from .payment_qr import REVIEW, read_payment_qr

MAX_AMOUNT = 10_000_000
DRAFT_TTL_MS = 5 * 60 * 1000
ORDER_CODE = re.compile(r"[A-Z0-9-]{1,24}")
PAYEE_ID = re.compile(r"DEMO-PAYEE-[0-9]{4}")
SESSION_ID = re.compile(r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")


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


def describe_intent(state, intent, data, trace):
    shop, invoice = intent.shop, intent.invoice
    if not shop:
        return {
            "status": "needs_context", "prompt": intent.prompt,
            "candidates": [candidate.public() for candidate in intent.candidates], "trace": trace,
        }
    amounts = []
    if invoice is None and data.get("history") is True and not state["historyCleared"]:
        visits = sorted(HISTORY[shop.id], key=lambda visit: visit.count, reverse=True)
        amounts = [{"amount": visit.amount, "count": visit.count} for visit in visits[:2]]
    note(trace, "merchant_profile", "Tra hồ sơ quầy",
         f"Người nhận đã đăng ký của {shop.name} là {mask(shop.payee)}.")
    if invoice:
        note(trace, "amount_source", "Lấy số tiền hóa đơn",
             f"{money(invoice['amount'])} từ hóa đơn {invoice['code']}.")
    else:
        note(trace, "amount_source", "Chuẩn bị lựa chọn số tiền",
             f"Có {len(amounts)} mức từng trả tại quầy." if amounts else "Để khách nhập số tiền lần mua này.")
    return {
        "status": "identified", "merchant": shop.public(), "recipient": mask(shop.payee),
        "invoice": public_invoice(invoice) if invoice else None, "source": intent.source,
        "amounts": amounts, "trace": trace,
    }


def suggest(state, data, location_choice=None):
    trace = []
    intent = resolve_intent(state, data, trace, location_choice)
    state["draft"] = None
    return describe_intent(state, intent, data, trace)


def demo_payload(payee, amount=0, order="-"):
    kind = "STATIC" if order == "-" else "INVOICE"
    body = f"QDEMO1|{kind}|{payee}|{amount}|{order}"
    return f"{body}|{crc_hqx(body.encode('ascii'), 0xFFFF):04X}"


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
        return not payload.startswith("QDEMO1|")
    return raw.get("kind") in ("unsupported", "undecodable")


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
        fields.append(field("Số tiền", money(invoice["amount"]), info["amount"] + " (" + info["currency"] + ")",
                            "match" if matches else "mismatch"))
        if not matches:
            result.update(status="mismatch", message="Số tiền hoặc tiền tệ trong QR khác hóa đơn mô phỏng đã chọn.")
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
    draft = {
        "id": str(uuid4()), "merchantId": shop.id, "recipient": shop.payee,
        "amount": amount, "amountSource": f"Hóa đơn {invoice['code']}" if invoice else "Khách chọn hoặc nhập",
        "order": invoice["code"] if invoice else None,
        "expiresAt": time_ns() // 1_000_000 + DRAFT_TTL_MS,
    }
    state["draft"] = draft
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
    if not shop or shop.payee != draft["recipient"] or (
        draft["order"] and (
            not invoice or invoice["status"] != "open" or invoice["shop"] != shop.id
            or invoice["amount"] != draft["amount"]
        )
    ):
        raise RequestError("Thông tin thu ngân đã thay đổi. Hãy kiểm tra lại giao dịch.", 409)
    if len(state["ledger"]) >= 100:
        raise RequestError("Sổ demo đã đầy. Mở phiên demo mới để tiếp tục.", 409)

    receipt = {
        "id": f"DQ-{uuid4().hex[:8].upper()}", "draftId": draft_id, "merchant": shop.name,
        "merchantId": shop.id, "recipient": mask(shop.payee), "amount": draft["amount"],
        "order": draft["order"], "createdAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    }
    if invoice:
        invoice["status"] = "paid"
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
