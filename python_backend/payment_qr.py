"""Parse real-world VietQR / EMVCo MPM and MoMo QR payloads."""

from binascii import crc_hqx
import re
from urllib.parse import parse_qs, urlsplit

MAX_QR_BYTES = 2953
INVALID_PAYMENT_QR = "Cấu trúc QR thanh toán chưa hợp lệ."
REVIEW = "Đã đọc dữ liệu trong QR. Hãy đối chiếu người nhận trong ứng dụng ngân hàng hoặc MoMo."
UNSAFE_QR_CHARS = re.compile(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]")
MOMO_LINK = re.compile(r"^https://(?:(?:test-)?payment|nhantien|me)\.momo\.vn/[^/\\\s]", re.IGNORECASE)

BANK_BINS = {
    "970403": "Sacombank",
    "970405": "Agribank",
    "970407": "Techcombank",
    "970415": "VietinBank",
    "970416": "ACB",
    "970418": "BIDV",
    "970422": "MBBank",
    "970423": "TPBank",
    "970424": "Shinhan Bank",
    "970426": "MSB",
    "970428": "Nam A Bank",
    "970431": "Eximbank",
    "970432": "VPBank",
    "970436": "Vietcombank",
    "970437": "HDBank",
    "970441": "VIB",
    "970443": "SHB",
    "970448": "OCB",
    "970449": "LPBank",
    "970454": "BVBank",
    "971025": "MoMo",
}


def emv_crc16(text):
    """Compute CRC-16/CCITT-FALSE over the UTF-8 bytes of an EMVCo payload."""
    return f"{crc_hqx(text.encode('utf-8'), 0xFFFF):04X}"


def mask_recipient(value):
    """Mask an account, wallet, or phone identifier to its trailing 4 characters."""
    return f"•••• {value[-4:]}" if len(value) > 4 else "••••"


def _parse_tlv_chars(text):
    fields = {}
    offset = 0
    total = len(text)
    while offset < total:
        header = text[offset:offset + 4]
        if len(header) != 4 or not header.isascii() or not header.isdigit():
            raise ValueError(INVALID_PAYMENT_QR)
        tag, size = header[:2], int(header[2:])
        offset += 4
        if size == 0 or offset + size > total or tag in fields:
            raise ValueError(INVALID_PAYMENT_QR)
        fields[tag] = text[offset:offset + size]
        offset += size
    return fields


def _parse_tlv_bytes(text):
    raw = text.encode("utf-8")
    fields = {}
    offset = 0
    total = len(raw)
    while offset < total:
        header_bytes = raw[offset:offset + 4]
        if len(header_bytes) != 4:
            raise ValueError(INVALID_PAYMENT_QR)
        try:
            header = header_bytes.decode("ascii")
        except UnicodeDecodeError as error:
            raise ValueError(INVALID_PAYMENT_QR) from error
        if not header.isdigit():
            raise ValueError(INVALID_PAYMENT_QR)
        tag, size = header[:2], int(header[2:])
        offset += 4
        if size == 0 or offset + size > total or tag in fields:
            raise ValueError(INVALID_PAYMENT_QR)
        try:
            fields[tag] = raw[offset:offset + size].decode("utf-8")
        except UnicodeDecodeError as error:
            raise ValueError(INVALID_PAYMENT_QR) from error
        offset += size
    return fields


def read_tlv(text):
    """Parse an EMVCo TLV string, falling back to UTF-8 byte lengths for non-ASCII issuers."""
    if not text:
        return {}
    try:
        return _parse_tlv_chars(text)
    except ValueError:
        if not text.isascii():
            return _parse_tlv_bytes(text)
        raise


def _extract_other_recipient(value):
    if not value:
        return None
    if len(value) >= 5 and value[:4].isascii() and value[:4].isdigit():
        try:
            nested = read_tlv(value)
        except ValueError:
            return mask_recipient(value)
        candidate = nested.get("01") or nested.get("02")
        return mask_recipient(candidate) if candidate else None
    return mask_recipient(value)


def read_emv(text):
    """Validate and extract payment fields from an EMVCo MPM / VietQR payload."""
    fields = read_tlv(text)
    keys = list(fields.keys())
    crc = fields.get("63", "")
    if not text.startswith("000201") or not keys or keys[-1] != "63" or not re.fullmatch(r"[0-9A-Fa-f]{4}", crc):
        raise ValueError(INVALID_PAYMENT_QR)
    if emv_crc16(text[:-4]) != crc.upper():
        raise ValueError("CRC của QR không khớp. Hãy kiểm tra lại ảnh hoặc mã tại quầy.")

    rails = [tag for tag in keys if "02" <= tag <= "51"]
    currency = fields.get("53", "")
    country = fields.get("58", "")
    initiation = fields.get("01")
    amount = fields.get("54")
    if (
        not rails
        or not re.fullmatch(r"[0-9]{3}", currency)
        or not re.fullmatch(r"[A-Z]{2}", country)
        or initiation not in (None, "11", "12")
        or (
            amount is not None
            and (len(amount) > 13 or not re.fullmatch(r"[0-9]+(?:\.[0-9]*)?", amount) or not re.search(r"[1-9]", amount))
        )
    ):
        raise ValueError(INVALID_PAYMENT_QR)

    extra = read_tlv(fields.get("62", ""))
    alternate = read_tlv(fields.get("64", ""))
    info = {
        "format": "EMVCo MPM",
        "crc": "Khớp",
        "country": country,
        "currency": currency,
    }
    optional = {
        "amount": amount,
        "merchantName": fields.get("59") or alternate.get("01"),
        "city": fields.get("60") or alternate.get("02"),
        "bill": extra.get("01"),
        "reference": extra.get("05"),
        "purpose": extra.get("08"),
        "initiation": {"11": "Tĩnh", "12": "Động"}.get(initiation),
    }
    for key, value in optional.items():
        if value is not None:
            info[key] = value

    for tag in rails:
        if tag < "26":
            continue
        network = read_tlv(fields[tag])
        guid = network.get("00")
        if not guid:
            raise ValueError(INVALID_PAYMENT_QR)
        if tag == "38" and guid == "A000000727":
            recipient = read_tlv(network.get("01", ""))
            bank = recipient.get("00", "")
            account = recipient.get("01", "")
            service = network.get("02") or "QRPUSH"
            if not re.fullmatch(r"[0-9]{6}", bank) or not account or len(account) > 25:
                raise ValueError(INVALID_PAYMENT_QR)
            if service not in {"QRIBFTTA", "QRIBFTTC", "QRPUSH"}:
                raise ValueError("Chưa hỗ trợ dịch vụ NAPAS ghi trong QR.")
            info["format"] = "VietQR / NAPAS"
            info["bankBin"] = bank
            if bank in BANK_BINS:
                info["bankName"] = BANK_BINS[bank]
            info["service"] = service
            info["recipient"] = mask_recipient(account)
        elif "recipient" not in info and network.get("01"):
            masked = _extract_other_recipient(network["01"])
            if masked:
                info["recipient"] = masked
    return info


def _read_momo_personal(text):
    parts = text.split("|")
    bad_momo = "Cấu trúc QR nhận tiền cá nhân MoMo chưa được hỗ trợ."
    if (
        len(parts) not in (8, 10)
        or (len(parts) == 10 and parts[9] != "transfer_myqr")
        or not re.fullmatch(r"(?:0[0-9]{9}|\+?84[0-9]{9})", parts[2])
        or parts[5] != "0"
        or parts[6] != "0"
        or not re.fullmatch(r"[0-9]{0,13}", parts[7])
    ):
        raise ValueError(bad_momo)
    info = {
        "format": "MoMo cá nhân (2|99)",
        "recipient": mask_recipient(parts[2]),
        "currency": "704",
    }
    if parts[3]:
        info["merchantName"] = parts[3]
    if parts[7] and int(parts[7]) > 0:
        info["amount"] = parts[7]
    if len(parts) == 10 and parts[8]:
        info["purpose"] = parts[8]
    return info


def _read_momo_link(text):
    parsed = urlsplit(text)
    info = {
        "format": "Liên kết thanh toán MoMo",
        "host": parsed.hostname,
    }
    if parsed.hostname in {"nhantien.momo.vn", "me.momo.vn"}:
        segment = parsed.path.lstrip("/").split("/", 1)[0]
        if segment:
            info["recipient"] = mask_recipient(segment)
        query = parse_qs(parsed.query)
        raw_amount = (query.get("amount") or query.get("a") or [None])[0]
        if raw_amount and re.fullmatch(r"[1-9][0-9]{0,12}", raw_amount):
            info["amount"] = raw_amount
            info["currency"] = "704"
        raw_note = (query.get("note") or query.get("message") or [None])[0]
        if raw_note:
            info["purpose"] = raw_note
    return info


def read_payment_qr(text):
    """Decode real VietQR, EMVCo MPM, or MoMo QR payloads into structured metadata."""
    if (
        not isinstance(text, str)
        or not text
        or len(text.encode("utf-8")) > MAX_QR_BYTES
        or UNSAFE_QR_CHARS.search(text)
    ):
        raise ValueError(INVALID_PAYMENT_QR)
    if text.startswith("00"):
        return read_emv(text)
    if text.startswith("2|99|"):
        return _read_momo_personal(text)
    if MOMO_LINK.match(text) and not re.search(r"[\\\s]", text):
        return _read_momo_link(text)
    raise ValueError("Chưa hỗ trợ định dạng QR này.")


def external_scan(raw):
    """Return True when the QR input is a non-QDEMO1 payload or scan failure."""
    if not isinstance(raw, dict):
        return False
    payload = raw.get("payload")
    if isinstance(payload, str):
        return not payload.startswith("QDEMO1|")
    return raw.get("kind") in {"unsupported", "undecodable"}


def parse_external_qr(raw):
    """Parse an external payment QR dict, returning (payment_qr, problem)."""
    if not isinstance(raw, dict):
        return None, INVALID_PAYMENT_QR
    if raw.get("kind") == "undecodable":
        return None, "Chưa đọc được QR trong ảnh. Hãy chụp lại hoặc dùng ảnh rõ hơn."
    payload = raw.get("payload")
    if raw.get("kind") == "unsupported" and not payload:
        return None, "Chưa hỗ trợ định dạng QR này."
    try:
        return read_payment_qr(payload), None
    except ValueError as error:
        return None, str(error)
