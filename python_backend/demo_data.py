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
        "name": "Quầy quen, QR tĩnh",
        "location": "near-com",
        "sample": "registered",
        "guide": "Thử chọn một mức từng trả hoặc nhập số tiền của lần mua này.",
    },
    {
        "id": "overlap",
        "name": "Hai quầy cùng giá 35.000 ₫",
        "location": "between",
        "expectedOrder": "B-3502",
        "sample": "invoice",
        "guide": "Hai quầy cùng nằm trong vùng sai số. Mã in trên phiếu của bạn là B-3502.",
    },
    {
        "id": "invoice-49",
        "name": "Hóa đơn đổi thành 49.000 ₫",
        "location": "near-com",
        "order": "A-4901",
        "sample": "invoice",
        "guide": "Hóa đơn hôm nay có giá 49.000 ₫. Mức từng trả thường là 35.000 ₫.",
    },
    {
        "id": "wrong-payee",
        "name": "QR ghi người nhận khác",
        "location": "near-com",
        "order": "A-4901",
        "sample": "wrong-payee",
        "guide": "Hãy đối chiếu người nhận đọc từ QR với hồ sơ của quầy.",
    },
    {
        "id": "wrong-amount",
        "name": "QR sai số tiền hóa đơn",
        "location": "near-com",
        "order": "A-4901",
        "sample": "wrong-amount",
        "guide": "QR ghi 35.000 ₫. Thu ngân đã lập hóa đơn 49.000 ₫.",
    },
    {
        "id": "unsupported",
        "name": "QR chứa liên kết ngoài",
        "location": "near-com",
        "order": "A-4901",
        "sample": "unsupported",
        "guide": "Ảnh QR mẫu chứa địa chỉ minh họa. Agent sẽ yêu cầu kiểm tra lại mã.",
    },
    {
        "id": "replay",
        "name": "Xác nhận hai lần",
        "location": "near-coffee",
        "order": "C-2901",
        "sample": "invoice",
        "guide": "Xác nhận giao dịch, sau đó bấm Gửi lại xác nhận để kiểm tra sổ giao dịch.",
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


def bootstrap(state):
    return {
        "merchants": [shop.public() for shop in SHOPS],
        "locations": [
            {"id": point.id, "name": point.name, "accuracy": point.accuracy}
            for point in LOCATIONS
        ],
        "scenarios": SCENARIOS,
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
        "status": record["status"],
        "policy": record["policy"],
        "agentRun": record["agentRun"],
        "events": record["events"],
        "createdAt": record["createdAt"],
        "updatedAt": record["updatedAt"],
    }
