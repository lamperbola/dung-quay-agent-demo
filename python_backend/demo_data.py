"""Synthetic shops, locations, history, and invoices for the demo."""

from dataclasses import dataclass


TRUSTFLOW_PREFIX = "QTF1"


@dataclass(frozen=True)
class Shop:
    id: str
    name: str
    category: str
    counter: str
    initials: str
    tone: str
    x: int
    y: int
    payee: str

    def public(self):
        return {
            "id": self.id,
            "name": self.name,
            "category": self.category,
            "counter": self.counter,
            "initials": self.initials,
            "tone": self.tone,
        }


@dataclass(frozen=True)
class Location:
    id: str
    name: str
    accuracy: int
    x: int
    y: int
    hour: int


@dataclass(frozen=True)
class Visit:
    amount: int
    count: int
    hour: int


SHOPS = (
    Shop("com-goc-san", "Cơm Góc Sân", "Cơm phần", "Sảnh A · Quầy 01", "CS", "iris", 0, 0, "DEMO-PAYEE-2101"),
    Shop("bun-quay-02", "Bún Quầy 02", "Bún và mì", "Sảnh A · Quầy 02", "B2", "mint", 10, 0, "DEMO-PAYEE-2102"),
    Shop("ca-phe-hien", "Cà phê Hiên", "Đồ uống", "Sảnh B · Quầy 03", "CH", "apricot", 50, 24, "DEMO-PAYEE-2103"),
)
LOCATIONS = (
    Location("near-com", "Trước quầy cơm", 7, -4, 0, 12),
    Location("between", "Giữa hai quầy sảnh A", 18, 5, 0, 12),
    Location("near-coffee", "Trong sảnh B", 6, 51, 24, 9),
)
HISTORY = {
    "com-goc-san": (Visit(35000, 4, 12), Visit(42000, 2, 13)),
    "bun-quay-02": (Visit(35000, 2, 12), Visit(40000, 1, 11)),
    "ca-phe-hien": (Visit(29000, 4, 9), Visit(39000, 1, 10)),
}
SHOPS_BY_ID = {shop.id: shop for shop in SHOPS}
LOCATIONS_BY_ID = {location.id: location for location in LOCATIONS}

SCENARIOS = (
    {
        "id": "familiar",
        "group": "Tìm quầy và số tiền",
        "name": "Quầy quen, QR tĩnh",
        "location": "near-com",
        "sample": "registered",
        "guide": "Thử chọn một mức từng trả hoặc nhập số tiền của lần mua này.",
    },
    {
        "id": "overlap",
        "group": "Tìm quầy và số tiền",
        "name": "Hai quầy cùng giá 35.000 ₫",
        "location": "between",
        "expectedOrder": "B-3502",
        "sample": "invoice",
        "guide": "Hai quầy cùng nằm trong vùng sai số. Mã in trên phiếu của bạn là B-3502.",
    },
    {
        "id": "invoice-49",
        "group": "Tìm quầy và số tiền",
        "name": "Hóa đơn đổi thành 49.000 ₫",
        "location": "near-com",
        "order": "A-4901",
        "sample": "invoice",
        "guide": "Hóa đơn hôm nay có giá 49.000 ₫. Mức từng trả thường là 35.000 ₫.",
    },
    {
        "id": "wrong-payee",
        "group": "Đối chiếu QR",
        "name": "QR ghi người nhận khác",
        "location": "near-com",
        "order": "A-4901",
        "sample": "wrong-payee",
        "guide": "Hãy đối chiếu người nhận đọc từ QR với hồ sơ của quầy.",
    },
    {
        "id": "wrong-amount",
        "group": "Đối chiếu QR",
        "name": "QR sai số tiền hóa đơn",
        "location": "near-com",
        "order": "A-4901",
        "sample": "wrong-amount",
        "guide": "QR ghi 35.000 ₫. Thu ngân đã lập hóa đơn 49.000 ₫.",
    },
    {
        "id": "unsupported",
        "group": "Đối chiếu QR",
        "name": "QR chứa liên kết ngoài",
        "location": "near-com",
        "order": "A-4901",
        "sample": "unsupported",
        "guide": "Ảnh QR mẫu chứa địa chỉ minh họa. Agent sẽ yêu cầu kiểm tra lại mã.",
    },
    {
        "id": "replay",
        "group": "Kiểm soát giao dịch",
        "name": "Xác nhận hai lần",
        "location": "near-coffee",
        "order": "C-2901",
        "sample": "invoice",
        "guide": "Xác nhận giao dịch, sau đó bấm Gửi lại xác nhận để kiểm tra sổ giao dịch.",
    },
    {
        "id": "no-location",
        "name": "Tắt vị trí, tra phiếu cà phê",
        "group": "Tìm quầy và số tiền",
        "location": None,
        "expectedOrder": "C-2901",
        "sample": "invoice",
        "guide": "Bạn chưa chia sẻ vị trí. Dùng phiếu C-2901 để tìm quầy và số tiền của đơn.",
    },
    {
        "id": "missing-slip",
        "name": "Quét hóa đơn khi chưa đưa phiếu",
        "group": "Đối chiếu QR",
        "location": None,
        "merchant": "com-goc-san",
        "sample": "invoice",
        "sampleOrder": "A-4901",
        "expectedOrder": "A-4901",
        "guide": "Kiểm tra QR trước khi tra phiếu. Sau đó tra mã A-4901 để xem vì sao quyết định thay đổi.",
    },
    {
        "id": "wrong-slip",
        "name": "Cùng quầy, quét nhầm đơn bên cạnh",
        "group": "Đối chiếu QR",
        "location": "near-com",
        "order": "A-4901",
        "sample": "invoice",
        "sampleOrder": "A-3501",
        "guide": "Bạn cầm phiếu A-4901 nhưng quét QR của đơn A-3501. So từng dòng ở bảng đối chiếu.",
    },
    {
        "id": "damaged-qr",
        "name": "QR hóa đơn bị lỗi CRC",
        "group": "Đối chiếu QR",
        "location": "near-com",
        "order": "A-4901",
        "sample": "bad-crc",
        "guide": "Thu ngân đã lập đúng hóa đơn. Kiểm tra xem agent dừng ở đâu khi nội dung QR bị lỗi.",
    },
    {
        "id": "bank-amount",
        "name": "VietQR đúng giá, chưa rõ chủ tài khoản",
        "group": "Đối chiếu QR",
        "location": None,
        "order": "A-4901",
        "sampleText": "00020101021238540010A00000072701240006970403011000000000000208QRIBFTTA53037045405490005802VN6304D7EE",
        "guide": "VietQR mẫu ghi 49.000 ₫. Kiểm tra xem số tiền khớp hóa đơn đã đủ để xác nhận người nhận chưa.",
    },
    {
        "id": "momo-mismatch",
        "name": "QR MoMo cá nhân lệch số tiền",
        "group": "Đối chiếu QR",
        "location": None,
        "order": "A-4901",
        "sampleText": "2|99|0900001234|Người nhận mẫu||0|0|35000||transfer_myqr",
        "guide": "QR MoMo mẫu ghi 35.000 ₫ trong khi hóa đơn A-4901 là 49.000 ₫. Agent tách dữ liệu QR và chặn trước xác nhận.",
    },
    {
        "id": "signed-order",
        "name": "Thu ngân phát hành QR có chữ ký",
        "group": "Kiểm soát giao dịch",
        "location": None,
        "order": "C-2901",
        "intentOrder": "C-2901",
        "guide": "Lấy QR do thu ngân phát hành, rồi kiểm tra chữ ký, hóa đơn và quyền tạo bản xem trước.",
    },
    {
        "id": "signed-other",
        "name": "QR có chữ ký thuộc một hóa đơn khác",
        "group": "Kiểm soát giao dịch",
        "location": None,
        "order": "A-3501",
        "intentOrder": "A-4901",
        "guide": "Phiếu cần trả là A-3501. Lấy QR đã ký cho A-4901 rồi kiểm tra lý do hồ sơ bị giữ ở TrustOps.",
    },
    {
        "id": "tampered-intent",
        "name": "QR có chữ ký bị sửa chữ ký",
        "group": "Kiểm soát giao dịch",
        "location": None,
        "order": "B-3502",
        "intentOrder": "B-3502",
        "tamperSignature": True,
        "guide": "Lấy QR có chữ ký cho B-3502 (mô phỏng bị sửa 1 ký tự chữ ký) để xem Policy Guardian tạm giữ giao dịch.",
    },
)


def fresh_session():
    return {
        "invoices": [
            {"code": "A-3501", "shop": "com-goc-san", "amount": 35000, "status": "open"},
            {"code": "B-3502", "shop": "bun-quay-02", "amount": 35000, "status": "open"},
            {"code": "A-4901", "shop": "com-goc-san", "amount": 49000, "status": "open"},
            {"code": "C-2901", "shop": "ca-phe-hien", "amount": 29000, "status": "open"},
        ],
        "historyCleared": False,
        "draft": None,
        "ledger": [],
        "paymentIntents": [],
        "cases": [],
    }


def public_invoice(invoice):
    return {**invoice, "merchant": SHOPS_BY_ID[invoice["shop"]].name}


def bootstrap(state, gemini_configured=False):
    return {
        "merchants": [shop.public() for shop in SHOPS],
        "locations": [
            {"id": point.id, "name": point.name, "accuracy": point.accuracy}
            for point in LOCATIONS
        ],
        "scenarios": SCENARIOS,
        "geminiConfigured": bool(gemini_configured),
        "historyCleared": state["historyCleared"],
        "receipts": state["ledger"],
        "invoices": [public_invoice(invoice) for invoice in state["invoices"]],
        "paymentIntents": [public_payment_intent(intent) for intent in state.get("paymentIntents", [])],
        "cases": [public_case(record) for record in state.get("cases", [])],
    }


def public_payment_intent(intent):
    return {
        "id": intent["id"],
        "payload": f"{TRUSTFLOW_PREFIX}|{intent['id']}|{intent['signature']}",
        "merchantId": intent["merchantId"],
        "recipient": f"•••• {intent['recipient'][-4:]}",
        "amount": intent["amount"],
        "currency": intent["currency"],
        "order": intent["order"],
        "issuedAt": intent["issuedAt"],
        "expiresAt": intent["expiresAt"],
        "status": intent["status"],
        "caseId": intent["caseId"],
    }


def public_case(record):
    return {
        "id": record["id"],
        "intentId": record["intentId"],
        "merchantId": record["merchantId"],
        "order": record["order"],
        "attemptedOrder": record.get("attemptedOrder"),
        "status": record["status"],
        "policy": record["policy"],
        "agentRun": record["agentRun"],
        "events": record["events"],
        "remediation": record.get("remediation"),
        "createdAt": record["createdAt"],
        "updatedAt": record["updatedAt"],
    }
