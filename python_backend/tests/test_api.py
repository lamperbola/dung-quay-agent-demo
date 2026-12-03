import json
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase
from unittest.mock import MagicMock, patch

from python_backend.app import DemoServer
from python_backend.payment_qr import emv_crc16
from python_backend.store import SessionStore

FIXTURES = Path(__file__).resolve().parents[2] / "test" / "fixtures" / "payment-qr.json"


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
            self.assertTrue(self.call("bootstrap")["geminiConfigured"])
            local_only = self.call("agent/suggest", {**near, "engine": "local"})
            self.assertEqual(local_only["merchant"]["id"], "com-goc-san")
            self.assertIn("local_ranker", [event["tool"] for event in local_only["trace"]])
            self.assertEqual(conn.request.call_count, 0)
            self.call("agent/suggest", {**near, "engine": "invalid-mode"}, status=400)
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
            statuses = iter([503, 200])
            reply("counter_1")
            def flip_status():
                response.status = next(statuses)
                return response
            conn.getresponse.return_value.__enter__.side_effect = flip_status
            recovered = self.call("agent/suggest", near)
            self.assertEqual(recovered["merchant"]["id"], "com-goc-san")
            conn.getresponse.return_value.__enter__.side_effect = None
            response.status = 200

            payloads = iter([
                {"choice": "counter_1"},
                {"choice": "amount_2", "reason": "Khung trưa hay gọi suất 42.000 ₫."},
            ])
            response.read.side_effect = lambda *_args: json.dumps({
                "candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(next(payloads))}]}}],
            }).encode()
            gemini_suggested = self.call("agent/suggest", {"location": "near-com", "history": True, "engine": "gemini"})
            self.assertEqual(gemini_suggested["suggestedAmount"]["amount"], 42000)
            self.assertEqual(gemini_suggested["suggestedAmount"]["source"], "gemini")

            response.read.side_effect = None
            response.read.return_value = json.dumps({
                "candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps({"choice": "ask", "reason": "Hai mức gần nhau."})}]}}],
            }).encode()
            gemini_ask = self.call("agent/suggest", {"merchant": "com-goc-san", "history": True, "engine": "gemini"})
            self.assertIsNone(gemini_ask["suggestedAmount"])

            reply("counter_1")
            calls = conn.request.call_count
            self.assertEqual(self.call("agent/suggest", {})["status"], "needs_context")
            self.call("agent/suggest", {**near, "merchant": "com-goc-san"})
            self.assertEqual(self.check("wrong-payee", location="near-com")["status"], "mismatch")
            draft = self.check(location="near-com")["preview"]
            self.call("agent/confirm", {"confirmed": True, "draft": draft["id"]})
            self.assertEqual(conn.request.call_count, calls)

    def test_parses_real_vietqr_emvco_and_momo_payloads(self):
        cases = json.loads(FIXTURES.read_text(encoding="utf-8"))
        for case in cases:
            with self.subTest(case=case["name"]):
                result = self.call("agent/check", {"qr": {"kind": "payload", "payload": case["payload"]}})
                self.assertEqual(result["status"], "needs_review")
                self.assertNotIn("preview", result)
                if case["expected"] is None:
                    self.assertNotIn("paymentQr", result)
                else:
                    for key, value in case["expected"].items():
                        self.assertEqual(result["paymentQr"].get(key), value)

    def test_compares_external_qr_amount_with_invoice_and_handles_momo_links_and_utf8_tlv(self):
        # VietQR with MoMo BIN 971025 and amount 49000 matching invoice A-4901
        momo_sub = "000697102501100900001234"
        tag38 = f"0010A00000072701{len(momo_sub):02d}{momo_sub}0208QRIBFTTA"
        prefix = f"00020101021238{len(tag38):02d}{tag38}53037045405490005802VN6304"
        momo_vietqr = prefix + emv_crc16(prefix)

        matched = self.call("agent/check", {"order": "A-4901", "qr": {"kind": "payload", "payload": momo_vietqr}})
        self.assertEqual(matched["status"], "needs_review")
        self.assertEqual(matched["paymentQr"]["bankName"], "MoMo")
        self.assertEqual(matched["fields"][0]["status"], "match")

        mismatch = self.call("agent/check", {"order": "B-3502", "qr": {"kind": "payload", "payload": momo_vietqr}})
        self.assertEqual(mismatch["status"], "mismatch")
        self.assertEqual(mismatch["fields"][0]["status"], "mismatch")

        # nhantien.momo.vn link with amount and note
        link_result = self.call("agent/check", {
            "order": "A-4901",
            "qr": {"kind": "payload", "payload": "https://nhantien.momo.vn/0900001234?amount=49000&note=Com"},
        })
        self.assertEqual(link_result["paymentQr"]["host"], "nhantien.momo.vn")
        self.assertEqual(link_result["paymentQr"]["recipient"], "•••• 1234")
        self.assertEqual(link_result["paymentQr"]["purpose"], "Com")
        self.assertEqual(link_result["fields"][0]["status"], "match")

        # UTF-8 byte-length TLV fallback for non-ASCII Vietnamese merchant name ("Quán Cơm" = 10 UTF-8 bytes)
        name_bytes = "Quán Cơm".encode("utf-8")
        tag26 = "0007momo.vn0104TEST"
        utf8_prefix = f"00020126{len(tag26):02d}{tag26}53037045802VN59{len(name_bytes):02d}Quán Cơm6304"
        utf8_qr = utf8_prefix + emv_crc16(utf8_prefix)
        utf8_result = self.call("agent/check", {"qr": {"kind": "payload", "payload": utf8_qr}})
        self.assertEqual(utf8_result["paymentQr"]["merchantName"], "Quán Cơm")
        self.assertEqual(utf8_result["paymentQr"]["crc"], "Khớp")

        # External QR check skips Gemini even when location is set and key is present
        with patch.object(self.server, "gemini_key", "test-key"), patch(
            "python_backend.gemini.HTTPSConnection"
        ) as connect:
            self.call("agent/check", {"location": "near-com", "qr": {"kind": "payload", "payload": momo_vietqr}})
            self.assertEqual(connect.call_count, 0)

    def test_issues_signed_payment_intent_that_the_multi_agent_workflow_can_allow(self):
        issued = self.call("cashier/intents", {"order": "A-4901"})
        self.assertTrue(issued["payload"].startswith("QTF1|"))
        self.assertEqual(issued["intent"]["order"], "A-4901")
        self.assertEqual(issued["intent"]["status"], "active")
        self.assertEqual(self.call("bootstrap")["paymentIntents"][0]["payload"], issued["payload"])

        checked = self.call("agent/check", {
            "order": "A-4901",
            "qr": {"kind": "payload", "payload": issued["payload"]},
        })
        self.assertEqual(checked["status"], "match")
        self.assertEqual(checked["preview"]["intentId"], issued["intent"]["id"])
        self.assertEqual(checked["policy"]["decision"], "ALLOW")
        self.assertRegex(checked["case"]["id"], r"^TF-")
        self.assertEqual([item["agent"] for item in checked["agentRun"]], [
            "QR Forensics Agent",
            "Payment Intent Agent",
            "Policy Guardian",
        ])
        self.assertEqual(self.call("bootstrap")["cases"][0]["status"], "allowed")

    def test_prevents_overlapping_active_payment_intents_for_one_invoice(self):
        self.call("cashier/intents", {"order": "A-4901"})
        duplicate, _ = self.request("cashier/intents", {"order": "A-4901"}, status=409)
        self.assertIn("Payment Intent đang còn hiệu lực", duplicate["error"])
        state = self.call("bootstrap")
        self.assertEqual(len(state["paymentIntents"]), 1)
        self.assertEqual(state["cases"][0]["status"], "issued")

    def test_holds_tampered_payment_intent_and_records_human_hold_decision(self):
        issued = self.call("cashier/intents", {"order": "A-4901"})
        tampered = issued["payload"][:-1] + ("b" if issued["payload"].endswith("a") else "a")

        held = self.call("agent/check", {
            "order": "A-4901", "qr": {"kind": "payload", "payload": tampered},
        })
        self.assertEqual(held["status"], "needs_review")
        self.assertNotIn("preview", held)
        self.assertEqual(held["policy"]["decision"], "HOLD")
        self.assertIn("INTENT_SIGNATURE_INVALID", held["policy"]["reasonCodes"])
        self.assertEqual(held["case"]["status"], "held")

        reviewed = self.call("ops/cases/decision", {"caseId": held["case"]["id"], "decision": "keep_hold"})
        self.assertEqual(reviewed["case"]["status"], "reviewed")
        self.assertEqual(reviewed["case"]["events"][0]["type"], "HOLD_REVIEWED")

    def test_keeps_human_reviewed_safety_hold_closed_to_original_signed_intent(self):
        issued = self.call("cashier/intents", {"order": "A-4901"})
        tampered = issued["payload"][:-1] + ("b" if issued["payload"].endswith("a") else "a")
        held = self.call("agent/check", {
            "order": "A-4901", "qr": {"kind": "payload", "payload": tampered},
        })
        self.call("ops/cases/decision", {"caseId": held["case"]["id"], "decision": "keep_hold"})

        retried = self.call("agent/check", {
            "order": "A-4901", "qr": {"kind": "payload", "payload": issued["payload"]},
        })
        self.assertEqual(retried["status"], "needs_review")
        self.assertNotIn("preview", retried)
        self.assertEqual(retried["policy"]["decision"], "HOLD")
        self.assertIn("CASE_REVIEWED_KEEP_HOLD", retried["policy"]["reasonCodes"])
        self.assertEqual(retried["case"]["status"], "reviewed")
        duplicate, _ = self.request("cashier/intents", {"order": "A-4901"}, status=409)
        self.assertIn("Payment Intent đang còn hiệu lực", duplicate["error"])

    def test_settles_allowed_payment_intent_once_and_updates_shared_case(self):
        issued = self.call("cashier/intents", {"order": "A-4901"})
        checked = self.call("agent/check", {
            "order": "A-4901", "qr": {"kind": "payload", "payload": issued["payload"]},
        })

        first = self.call("agent/confirm", {"confirmed": True, "draft": checked["preview"]["id"]})
        second = self.call("agent/confirm", {"confirmed": True, "draft": checked["preview"]["id"]})
        self.assertFalse(first["replayed"])
        self.assertTrue(second["replayed"])
        self.assertEqual(first["receipt"]["caseId"], issued["case"]["id"])

        state = self.call("bootstrap")
        self.assertEqual(state["paymentIntents"][0]["status"], "consumed")
        self.assertEqual(state["cases"][0]["status"], "settled")
        self.assertEqual(state["cases"][0]["events"][0]["type"], "SETTLEMENT_CONFIRMED")

    def test_grouped_demo_scenarios_cover_external_qr_and_signed_mismatches(self):
        boot = self.call("bootstrap")
        scenarios = {item["id"]: item for item in boot["scenarios"]}
        self.assertEqual(len(scenarios), 16)
        for scenario_id in (
            "no-location", "missing-slip", "wrong-slip", "damaged-qr",
            "bank-amount", "momo-mismatch", "signed-order", "signed-other", "tampered-intent",
        ):
            self.assertIn(scenario_id, scenarios)
            self.assertTrue(scenarios[scenario_id]["group"])

        momo = scenarios["momo-mismatch"]
        momo_check = self.call("agent/check", {
            "order": momo["order"],
            "qr": {"kind": "payload", "payload": momo["sampleText"]},
        })
        self.assertEqual(momo_check["status"], "mismatch")
        self.assertEqual(momo_check["paymentQr"]["format"], "MoMo cá nhân (2|99)")
        self.assertEqual(momo_check["fields"][0]["status"], "mismatch")
        self.assertEqual([item["tool"] for item in momo_check["trace"]], ["parse_qr", "compare_evidence"])

        bank = scenarios["bank-amount"]
        bank_check = self.call("agent/check", {
            "order": bank["order"],
            "qr": {"kind": "payload", "payload": bank["sampleText"]},
        })
        self.assertEqual(bank_check["status"], "needs_review")
        self.assertEqual(bank_check["fields"][0]["status"], "match")
        self.assertEqual([item["tool"] for item in bank_check["trace"]], ["parse_qr", "compare_evidence", "request_review"])

        signed_other = scenarios["signed-other"]
        issued = self.call("cashier/intents", {"order": signed_other["intentOrder"]})
        held = self.call("agent/check", {
            "order": signed_other["order"],
            "qr": {"kind": "payload", "payload": issued["payload"]},
        })
        self.assertEqual(held["policy"]["decision"], "HOLD")
        self.assertIn("INTENT_MISMATCH", held["policy"]["reasonCodes"])
        by_label = {item["label"]: item["status"] for item in held["fields"]}
        self.assertEqual(by_label["Payment Intent"], "mismatch")
        self.assertEqual(by_label["Chữ ký QR"], "match")

        tampered = scenarios["tampered-intent"]
        issued_tampered = self.call("cashier/intents", {"order": tampered["intentOrder"]})
        bad_payload = issued_tampered["payload"][:-1] + ("1" if issued_tampered["payload"].endswith("0") else "0")
        held_tampered = self.call("agent/check", {
            "order": tampered["order"],
            "qr": {"kind": "payload", "payload": bad_payload},
        })
        self.assertEqual(held_tampered["policy"]["decision"], "HOLD")
        self.assertIn("INTENT_SIGNATURE_INVALID", held_tampered["policy"]["reasonCodes"])
        by_label_tampered = {item["label"]: item["status"] for item in held_tampered["fields"]}
        self.assertEqual(by_label_tampered["Chữ ký QR"], "mismatch")

    def test_trustops_ai_remediation_advisor_and_user_confirmation(self):
        self.call("bootstrap")
        issued = self.call("cashier/intents", {"order": "B-3502"})
        tampered = issued["payload"][:-1] + ("b" if issued["payload"].endswith("a") else "a")
        held = self.call("agent/check", {"order": "B-3502", "qr": {"kind": "payload", "payload": tampered}})
        self.assertEqual(held["case"]["status"], "held")

        local_advice = self.call("ops/cases/advise", {"caseId": held["case"]["id"], "engine": "local"})
        self.assertEqual(local_advice["remediation"]["source"], "local_advisor")
        self.assertEqual(local_advice["remediation"]["authority"], "advisory-only")
        self.assertEqual(local_advice["remediation"]["recommendedAction"], "reissue_intent")
        self.assertIn("B-3502", local_advice["remediation"]["followUpQuestion"])

        with patch.object(self.server, "gemini_key", "test-key"), \
             patch("python_backend.gemini.HTTPSConnection") as connection:
            conn = connection.return_value
            response = MagicMock(status=200)
            response.read.return_value = json.dumps({
                "candidates": [{
                    "finishReason": "STOP",
                    "content": {
                        "parts": [{
                            "text": json.dumps({
                                "diagnosis": "Chữ ký QR cho hóa đơn B-3502 không khớp bản ghi đã phát hành.",
                                "proposedFix": "Khóa vĩnh viễn mã lỗi này và cấp Payment Intent mới cho B-3502.",
                                "followUpQuestion": "Bạn đã kiểm tra tại Bún Quầy 02 chưa và muốn cấp QR mới không?",
                                "recommendedAction": "reissue_intent",
                            })
                        }]
                    },
                }]
            }).encode()
            conn.getresponse.return_value.__enter__.return_value = response

            gemini_advice = self.call("ops/cases/advise", {"caseId": held["case"]["id"], "engine": "gemini"})
            self.assertEqual(gemini_advice["remediation"]["source"], "gemini")
            self.assertEqual(gemini_advice["remediation"]["authority"], "advisory-only")
            self.assertTrue(any(ev["type"] == "AI_REMEDIATION_PROPOSED" for ev in gemini_advice["case"]["events"]))

        self.call("ops/cases/remediate", {"caseId": held["case"]["id"], "action": "release_hold"}, status=400)

        remediated = self.call("ops/cases/remediate", {
            "caseId": held["case"]["id"],
            "action": "reissue_intent",
            "note": "Đã kiểm tra tại quầy, cấp mã mới.",
        })
        self.assertEqual(remediated["case"]["status"], "reviewed")
        self.assertEqual(remediated["remediation"]["resolution"]["action"], "reissue_intent")
        self.assertIsNotNone(remediated["newIntent"])
        self.assertNotEqual(remediated["newIntent"]["intent"]["id"], issued["intent"]["id"])

        retry_old = self.call("agent/check", {
            "order": "B-3502",
            "qr": {"kind": "payload", "payload": issued["payload"]},
        })
        self.assertEqual(retry_old["policy"]["decision"], "HOLD")
        self.assertIn("CASE_REVIEWED_KEEP_HOLD", retry_old["policy"]["reasonCodes"])

        checked_new = self.call("agent/check", {
            "order": "B-3502",
            "qr": {"kind": "payload", "payload": remediated["newIntent"]["payload"]},
        })
        self.assertEqual(checked_new["policy"]["decision"], "ALLOW")
        settled = self.call("agent/confirm", {"confirmed": True, "draft": checked_new["preview"]["id"]})
        self.assertEqual(settled["receipt"]["order"], "B-3502")

        self.call("ops/cases/remediate", {"caseId": held["case"]["id"], "action": "reissue_intent"}, status=409)

        issued_other = self.call("cashier/intents", {"order": "A-4901"})
        held_mismatch = self.call("agent/check", {
            "order": "A-3501",
            "qr": {"kind": "payload", "payload": issued_other["payload"]},
        })
        self.assertEqual(held_mismatch["case"]["attemptedOrder"], "A-3501")
        mismatch_advice = self.call("ops/cases/advise", {"caseId": held_mismatch["case"]["id"], "engine": "local"})
        self.assertEqual(mismatch_advice["remediation"]["recommendedAction"], "recheck_slip")
        self.assertIn("A-3501", mismatch_advice["remediation"]["diagnosis"])
        slip_confirmed = self.call("ops/cases/remediate", {
            "caseId": held_mismatch["case"]["id"],
            "action": "recheck_slip",
            "note": "Hướng dẫn khách kiểm tra lại phiếu A-3501.",
        })
        self.assertEqual(slip_confirmed["case"]["status"], "reviewed")
        self.assertEqual(slip_confirmed["openCheckoutOrder"], "A-3501")

    def test_checkout_ai_fix_advisor_and_settled_replay_protection(self):
        self.call("bootstrap")
        momo_check = self.call("agent/check", {
            "order": "A-4901",
            "qr": {"kind": "payload", "payload": "2|99|0900001234|Người nhận mẫu||0|0|35000||transfer_myqr"},
        })
        self.assertEqual(momo_check["status"], "mismatch")
        self.assertEqual(momo_check["fields"][0]["observed"], "35.000 ₫")

        local_fix = self.call("agent/advise-fix", {
            "scenarioId": "momo-mismatch",
            "status": momo_check["status"],
            "message": momo_check["message"],
            "order": "A-4901",
            "fields": momo_check["fields"],
            "paymentQr": momo_check["paymentQr"],
            "engine": "local",
        })
        self.assertEqual(local_fix["advice"]["source"], "local_advisor")
        self.assertEqual(local_fix["advice"]["recommendedAction"], "switch_invoice_qr")

        with patch.object(self.server, "gemini_key", "test-key"), \
             patch("python_backend.gemini.HTTPSConnection") as connection:
            conn = connection.return_value
            response = MagicMock(status=200)
            response.read.return_value = json.dumps({
                "candidates": [{
                    "finishReason": "STOP",
                    "content": {
                        "parts": [{
                            "text": json.dumps({
                                "diagnosis": "Số tiền trên QR MoMo (35.000 ₫) khác hóa đơn A-4901 (49.000 ₫).",
                                "proposedFix": "Bỏ mã QR bị lệch và đổi sang QR hóa đơn A-4901 từ thu ngân.",
                                "followUpQuestion": "Bạn có muốn đổi sang QR hóa đơn A-4901 để đối chiếu lại không?",
                                "recommendedAction": "switch_invoice_qr",
                            })
                        }]
                    },
                }]
            }).encode()
            conn.getresponse.return_value.__enter__.return_value = response
            gemini_fix = self.call("agent/advise-fix", {
                "scenarioId": "momo-mismatch",
                "status": momo_check["status"],
                "message": momo_check["message"],
                "order": "A-4901",
                "fields": momo_check["fields"],
                "paymentQr": momo_check["paymentQr"],
                "engine": "gemini",
            })
            self.assertEqual(gemini_fix["advice"]["source"], "gemini")
            self.assertEqual(gemini_fix["advice"]["authority"], "advisory-only")

        issued = self.call("cashier/intents", {"order": "C-2901"})
        allowed = self.call("agent/check", {"order": "C-2901", "qr": {"kind": "payload", "payload": issued["payload"]}})
        self.call("agent/confirm", {"confirmed": True, "draft": allowed["preview"]["id"]})
        replay_on_other = self.call("agent/check", {
            "order": "A-4901",
            "qr": {"kind": "payload", "payload": issued["payload"]},
        })
        self.assertEqual(replay_on_other["policy"]["decision"], "HOLD")
        self.assertEqual(replay_on_other["case"]["status"], "settled")
        self.assertEqual(replay_on_other["case"]["events"][0]["type"], "SETTLED_INTENT_REPLAY_BLOCKED")
