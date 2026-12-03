"""Run the shared Đúng Quầy UI and agent API on a local Python server."""

import argparse
from functools import partial
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import os
from pathlib import Path
import sqlite3
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from .agent import (
    SESSION_ID, RequestError, advise_checkout_fix, advise_held_case, check_qr, clear_history, confirm, create_invoice,
    create_payment_intent, external_scan, remediate_held_case, review_held_case, sample_qr, suggest,
)
from .demo_data import bootstrap, fresh_session
from .gemini import DEFAULT_MODEL, amount_choice, checkout_fix_advice, location_choice, remediation_advice
from .store import SESSION_TTL, SessionStore

PROJECT = Path(__file__).resolve().parents[1]
DEFAULT_DATABASE = PROJECT / ".data" / "dung-quay-python.sqlite3"
COOKIE = "dq_python_demo"
BODY_LIMIT = 8192
POST_ROUTES = {
    "/api/agent/suggest": suggest,
    "/api/agent/check": check_qr,
    "/api/agent/advise-fix": advise_checkout_fix,
    "/api/agent/confirm": confirm,
    "/api/cashier/invoices": create_invoice,
    "/api/cashier/intents": create_payment_intent,
    "/api/ops/cases/decision": review_held_case,
    "/api/ops/cases/advise": advise_held_case,
    "/api/ops/cases/remediate": remediate_held_case,
    "/api/privacy/history": clear_history,
}
HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
        "connect-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
    ),
}


def load_assets():
    js_type = "text/javascript; charset=utf-8"
    files = {
        "/index.html": ("public/index.html", "text/html; charset=utf-8"),
        "/styles.css": ("public/styles.css", "text/css; charset=utf-8"),
        "/app.js": ("public/app.js", js_type),
        "/vendor/jsqr.js": ("node_modules/jsqr/dist/jsQR.js", js_type),
        "/vendor/qrcode.js": ("node_modules/qrcode-generator/qrcode.js", js_type),
    }
    try:
        assets = {route: (mime, (PROJECT / file).read_bytes()) for route, (file, mime) in files.items()}
        license_text = (PROJECT / "node_modules/jsqr/LICENSE").read_bytes()
    except FileNotFoundError as error:
        if "node_modules" in Path(error.filename).parts:
            raise RuntimeError("Chạy npm ci trong thư mục demo để chuẩn bị thư viện QR cho giao diện.") from error
        raise
    mime, jsqr = assets["/vendor/jsqr.js"]
    assets["/vendor/jsqr.js"] = (mime, b"/*\n" + license_text + b"\n*/\n" + jsqr)
    assets["/"] = assets["/index.html"]
    return assets


class DemoServer(ThreadingHTTPServer):
    def __init__(self, port, database):
        self.assets = load_assets()
        self.store = SessionStore(database)
        self.gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
        self.gemini_model = os.environ.get("GEMINI_MODEL") or DEFAULT_MODEL
        super().__init__(("127.0.0.1", port), DemoHandler)


class DemoHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            host = (self.headers.get("Host") or "").lower()
            port = self.server.server_port
            if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
                raise RequestError("Yêu cầu cần đến từ máy chủ demo cục bộ.", 403)
            target = urlsplit(self.path)
            if target.scheme or target.netloc:
                raise RequestError("Đường dẫn yêu cầu chưa hợp lệ.")
            route = target.path
            if route.startswith("/api/"):
                data, cookie = self.api(route, target.query, host)
                self.send_json(data, cookie=cookie)
            elif self.command in {"GET", "HEAD"} and route in self.server.assets:
                mime, body = self.server.assets[route]
                self.send_asset(body, mime)
            else:
                raise RequestError("Không tìm thấy trang.", 404)
        except RequestError as error:
            self.send_json({"error": str(error)}, status=error.status)
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except (ValueError, sqlite3.Error):
            logging.exception("Demo request failed")
            self.send_json({"error": "Có lỗi khi xử lý giao dịch mô phỏng. Hãy thử lại."}, status=500)

    do_HEAD = do_GET
    do_POST = do_GET
    do_OPTIONS = do_GET

    def api(self, route, query_string, host):
        session_id, cookie = self.session()
        if self.command == "GET":
            if route == "/api/bootstrap":
                return bootstrap(self.server.store.read(session_id), bool(self.server.gemini_key)), cookie
            if route == "/api/qr":
                query = parse_qs(query_string)
                state = self.server.store.read(session_id)
                params = [query.get(key, [None])[0] for key in ("kind", "merchant", "order")]
                return sample_qr(state, *params), cookie
            raise RequestError("Không tìm thấy API này.", 404)
        if self.command != "POST":
            raise RequestError("Phương thức không được hỗ trợ.", 405)
        data = self.read_json()
        origin = self.headers.get("Origin")
        if origin and origin != f"http://{host}":
            raise RequestError("Yêu cầu cần đến từ trang demo.", 403)
        if route == "/api/session/new":
            return bootstrap(fresh_session(), bool(self.server.gemini_key)), self.new_cookie()
        action = POST_ROUTES.get(route)
        if action is None:
            raise RequestError("Không tìm thấy API này.", 404)
        if action is suggest or (action is check_qr and not external_scan(data.get("qr"))):
            choice = location_choice(data, self.server.gemini_key, self.server.gemini_model)
            if action is suggest:
                current_state = self.server.store.read(session_id)
                suggested_amount = amount_choice(current_state, data, choice, self.server.gemini_key, self.server.gemini_model)
                action = partial(action, location_choice=choice, amount_choice=suggested_amount)
            else:
                action = partial(action, location_choice=choice)
        elif action is advise_held_case:
            current_state = self.server.store.read(session_id)
            outcome = remediation_advice(current_state, data, self.server.gemini_key, self.server.gemini_model)
            action = partial(action, remediation_outcome=outcome)
        elif action is advise_checkout_fix:
            current_state = self.server.store.read(session_id)
            outcome = checkout_fix_advice(current_state, data, self.server.gemini_key, self.server.gemini_model)
            action = partial(action, checkout_fix_outcome=outcome)
        return self.server.store.update(session_id, action, data), cookie

    @staticmethod
    def new_cookie(session_id=None):
        session_id = session_id or str(uuid4())
        return f"{COOKIE}={session_id}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_TTL}"

    def session(self):
        try:
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            cookies = {}
        if COOKIE in cookies and SESSION_ID.fullmatch(cookies[COOKIE].value):
            return cookies[COOKIE].value, None
        session_id = str(uuid4())
        return session_id, self.new_cookie(session_id)

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise RequestError("Yêu cầu cần dùng JSON.", 415)
        sizes = self.headers.get_all("Content-Length") or []
        if self.headers.get("Transfer-Encoding") or len(sizes) != 1:
            raise RequestError("Yêu cầu cần có kích thước hợp lệ.", 400)
        size = sizes[0]
        if not size.isascii() or not size.isdigit():
            raise RequestError("Yêu cầu cần có kích thước hợp lệ.", 400)
        if len(size) > 6:
            raise RequestError("Yêu cầu vượt quá kích thước cho phép.", 413)
        length = int(size)
        if length > BODY_LIMIT:
            # Drain small oversized requests so the client gets the 413 before the socket closes.
            if length <= 2 * BODY_LIMIT:
                self.connection.settimeout(1)
                try:
                    self.rfile.read(length)
                except TimeoutError:
                    pass
            raise RequestError("Yêu cầu vượt quá kích thước cho phép.", 413)
        try:
            self.connection.settimeout(10)
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
            if len(raw) != length or not isinstance(data, dict):
                raise ValueError("Expected one complete JSON object")
        except ValueError as error:
            raise RequestError("Yêu cầu JSON chưa hợp lệ.") from error
        return data

    def send_json(self, data, status=200, cookie=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_asset(body, "application/json; charset=utf-8", status, cookie)

    def send_asset(self, body, content_type, status=200, cookie=None):
        self.send_response(status)
        for key, value in HEADERS.items():
            self.send_header(key, value)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def log_request(self, code="-", size="-"):
        # Content and identifiers from the checkout stay out of access logs.
        return


def main():
    parser = argparse.ArgumentParser(description="Chạy bản demo Đúng Quầy bằng Python.")
    parser.add_argument("--port", type=int, default=8788)
    parser.add_argument("--database", type=Path, default=DEFAULT_DATABASE)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Chọn cổng từ 1024 đến 65535.")
    try:
        server = DemoServer(args.port, args.database)
    except (OSError, RuntimeError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")
    print(f"Đúng Quầy · Python · http://127.0.0.1:{server.server_port}", flush=True)
    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
