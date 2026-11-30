import json
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase
from unittest.mock import patch

from python_backend.app import DemoServer
from python_backend.store import SessionStore


class PythonApiTest(TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = TemporaryDirectory(prefix="dung-quay-python-test-")
        cls.addClassCleanup(temporary.cleanup)
        cls.database = Path(temporary.name) / "test.sqlite3"
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            cls.server = DemoServer(0, cls.database)
        cls.addClassCleanup(cls.server.server_close)
        thread = Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join, 5)
        cls.addClassCleanup(cls.server.shutdown)

    def setUp(self):
        self.cookie = ""
        _, cookie = self.request("bootstrap")
        self.cookie = cookie.split(";", 1)[0]

    def request(self, route, data=None, *, status=200, headers=None):
        request_headers = {"Cookie": self.cookie}
        if data is not None:
            request_headers["Content-Type"] = "application/json"
        if headers:
            request_headers.update(headers)
        with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=8)) as connection:
            connection.request(
                "GET" if data is None else "POST",
                "/api/" + route,
                None if data is None else json.dumps(data),
                request_headers,
            )
            response = connection.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, status, result)
            return result, response.getheader("Set-Cookie")

    def call(self, route, data=None, **kwargs):
        return self.request(route, data, **kwargs)[0]

    def qr(self, kind, order="B-3502"):
        return self.call(f"qr?kind={kind}&order={order}")

    def check(self, kind="invoice", order="B-3502", **context):
        qr = self.qr(kind, order)
        return self.call("agent/check", {
            "order": order, **context, "qr": {"kind": "payload", "payload": qr["payload"]},
        })

    def test_ranks_a_familiar_shop_and_waits_for_a_chosen_amount(self):
        nearby = {"location": "near-com", "history": True}
        suggestion = self.call("agent/suggest", nearby)
        self.assertEqual(suggestion["merchant"]["id"], "com-goc-san")
        self.assertEqual([item["amount"] for item in suggestion["amounts"]], [35000, 42000])
        payload = {**nearby, "qr": {"kind": "registered"}}
        self.assertEqual(self.call("agent/check", payload)["status"], "needs_review")
        checked = self.call("agent/check", {**payload, "amount": 42000})
        self.assertEqual(checked["preview"]["amount"], 42000)
        self.assertEqual(self.call("bootstrap")["receipts"], [])

    def test_requires_invoice_evidence_at_two_nearby_counters_of_the_same_price(self):
        nearby = {"location": "between", "history": True}
        suggestion = self.call("agent/suggest", nearby)
        self.assertEqual(suggestion["status"], "needs_context")
        self.assertEqual(len(suggestion["candidates"]), 2)
        scanned = {"kind": "payload", **self.qr("invoice")}
        unsolicited = self.call("agent/check", {**nearby, "qr": scanned})
        self.assertEqual(unsolicited["status"], "needs_context")
        matched = self.call("agent/check", {**nearby, "order": " b-3502 ", "qr": scanned})
        self.assertEqual(matched["status"], "match")
        self.assertEqual(matched["preview"]["merchantId"], "bun-quay-02")
        self.assertEqual(matched["preview"]["amount"], 35000)

    def test_rejects_qr_mismatches_and_unsupported_formats(self):
        for kind, label in (("wrong-payee", "Người nhận"), ("wrong-amount", "Số tiền")):
            with self.subTest(kind=kind):
                result = self.check(kind)
                self.assertEqual(result["status"], "mismatch")
                self.assertNotIn("preview", result)
                self.assertEqual(
                    [row["label"] for row in result["fields"] if row["status"] == "mismatch"],
                    [label],
                )
        for kind in ("unsupported", "bad-crc"):
            with self.subTest(kind=kind):
                result = self.check(kind)
                self.assertEqual(result["status"], "needs_review")
                self.assertNotIn("preview", result)

    def test_uses_a_recent_invoice_instead_of_the_historical_amount(self):
        result = self.check(order="A-4901", amount=35000, history=True)
        self.assertEqual(result["preview"]["amount"], 49000)
        self.assertEqual(result["preview"]["amountSource"], "Hóa đơn A-4901")

    def test_records_one_receipt_under_parallel_confirmations(self):
        result = self.check()
        confirmation = {"confirmed": True, "draft": result["preview"]["id"]}
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = list(pool.map(lambda _: self.call("agent/confirm", confirmation), range(2)))
        self.assertEqual(first["receipt"]["id"], second["receipt"]["id"])
        self.assertEqual({first["replayed"], second["replayed"]}, {True, False})
        saved = SessionStore(self.database).read(self.cookie.split("=", 1)[1])
        self.assertEqual(len(saved["ledger"]), 1)
        invoice = next(invoice for invoice in saved["invoices"] if invoice["code"] == "B-3502")
        self.assertEqual(invoice["status"], "paid")

    def test_rejects_replaced_expired_and_foreign_drafts(self):
        old = self.check()["preview"]
        current = self.check()["preview"]
        self.call("agent/confirm", {"confirmed": True, "draft": old["id"]}, status=409)
        self.call(
            "agent/confirm",
            {"confirmed": True, "draft": current["id"]},
            headers={"Cookie": ""},
            status=409,
        )
        expired_time = current["expiresAt"] * 1_000_000
        with patch("python_backend.agent.time_ns", return_value=expired_time):
            self.call("agent/confirm", {"confirmed": True, "draft": current["id"]}, status=409)

    def test_cashier_invoice_and_history_preferences_use_the_same_session(self):
        invoice = self.call("cashier/invoices", {"merchant": "bun-quay-02", "amount": 63000})
        result = self.call("agent/check", {
            "order": invoice["invoice"]["code"],
            "qr": {"kind": "payload", "payload": invoice["payload"]},
        })
        self.assertEqual(result["preview"]["amount"], 63000)
        self.call("privacy/history", {})
        suggestion = self.call("agent/suggest", {"merchant": "com-goc-san", "history": True})
        self.assertEqual(suggestion["amounts"], [])
        self.assertTrue(self.call("bootstrap")["historyCleared"])
        fresh, new_cookie = self.request("session/new", {})
        self.assertFalse(fresh["historyCleared"])
        self.assertNotEqual(new_cookie.split(";", 1)[0], self.cookie)

    def test_body_validation_and_local_origin(self):
        self.call("agent/suggest", [], status=400)
        self.call("agent/suggest", {"order": "x" * 9000}, status=413)
        self.call("agent/suggest", {}, headers={"Origin": "https://example.invalid"}, status=403)

    def test_gemini_location_choice_and_local_payment_checks(self):
        near = {"location": "near-com", "history": True, "qr": {"kind": "registered"}, "amount": 42000}
        with patch.object(self.server, "gemini_key", "test-key"), patch(
            "python_backend.gemini.HTTPSConnection"
        ) as connect:
            conn = connect.return_value
            response = conn.getresponse.return_value.__enter__.return_value
            response.status = 200

            def reply(choice):
                response.read.return_value = json.dumps({"candidates": [{"finishReason": "STOP",
                    "content": {"parts": [{"text": json.dumps({"choice": choice})}]}}]}).encode()

            reply("counter_1")
            suggestion = self.call("agent/suggest", near)
            self.assertEqual(suggestion["merchant"]["id"], "com-goc-san")
            self.assertIn("gemini", [event["tool"] for event in suggestion["trace"]])
            method, path, body, headers = conn.request.call_args.args
            self.assertEqual(connect.call_args.args, ("generativelanguage.googleapis.com",))
            self.assertEqual((method, path), ("POST", f"/v1beta/models/{self.server.gemini_model}:generateContent"))
            self.assertEqual(headers["x-goog-api-key"], "test-key")
            evidence = json.loads(json.loads(body)["contents"][0]["parts"][0]["text"])
            self.assertEqual(evidence, {"accuracyM": 7, "counters": [
                {"id": "counter_1", "distanceM": 4}, {"id": "counter_2", "distanceM": 14},
            ]})
            self.assertEqual(self.call("agent/check", {**near, "location": "between"})["status"], "needs_context")
            for choice in ("ask", "counter_2", "unknown"):
                reply(choice)
                result = self.call("agent/check", near)
                self.assertEqual(result["status"], "needs_context")
                self.assertNotIn("preview", result)
            response.status = 429
            self.assertEqual(self.call("agent/suggest", near)["status"], "needs_context")
            calls = conn.request.call_count
            self.assertEqual(self.call("agent/suggest", {})["status"], "needs_context")
            self.call("agent/suggest", {**near, "merchant": "com-goc-san"})
            self.assertEqual(self.check("wrong-payee", location="near-com")["status"], "mismatch")
            draft = self.check(location="near-com")["preview"]
            self.call("agent/confirm", {"confirmed": True, "draft": draft["id"]})
            self.assertEqual(conn.request.call_count, calls)
