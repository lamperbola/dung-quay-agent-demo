import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { demoPayload, handle, memoryStore, parseQr } from "../server/worker.mjs";

const paymentFixtures = JSON.parse(
  readFileSync(new URL("./fixtures/payment-qr.json", import.meta.url), "utf8"),
);

function client(store = memoryStore(), env = {}) {
  let cookie;
  return async (endpoint, input, expected = 200) => {
    const headers = cookie ? { Cookie: cookie } : {};
    if (input !== undefined) headers["Content-Type"] = "application/json";
    const request = new Request("http://127.0.0.1:8787/api/" + endpoint, {
      method: input === undefined ? "GET" : "POST",
      headers,
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const response = await handle(request, store, {}, env);
    const setCookie = response.headers.get("Set-Cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return body;
  };
}

const registered = { kind: "registered" };
const nearCom = { location: "near-com", history: true };
const payload = (body) => ({ kind: "payload", payload: body.payload });

test("Ranks a nearby shop, offers history, and takes the amount the customer chooses", async () => {
  const call = client();
  await call("bootstrap");
  const sources = await call("agent/suggest", nearCom);
  assert.equal(sources.merchant.id, "com-goc-san");
  assert.deepEqual(sources.amounts.map(({ amount }) => amount), [35000, 42000]);
  assert.equal(sources.suggestedAmount.amount, 35000);
  assert.equal(sources.suggestedAmount.source, "local_ranker");
  assert.ok(sources.trace.some((event) => event.tool === "suggest_amount"));
  const needAmount = await call("agent/check", { ...nearCom, qr: registered });
  assert.equal(needAmount.status, "needs_review");
  assert.equal(needAmount.preview, undefined);
  const result = await call("agent/check", { ...nearCom, amount: 42000, qr: registered });
  assert.equal(result.status, "match");
  assert.equal(result.preview.amount, 42000);
  assert.equal((await call("bootstrap")).receipts.length, 0);
});

test("Asks for independent order evidence when two shops overlap", async () => {
  const call = client();
  await call("bootstrap");
  const ambiguous = await call("agent/suggest", { location: "between", history: true });
  assert.equal(ambiguous.status, "needs_context");
  assert.equal(ambiguous.candidates.length, 2);
  const qr = payload(await call("qr?kind=invoice&order=B-3502"));
  const withoutOrder = await call("agent/check", { location: "between", amount: 35000, qr });
  assert.equal(withoutOrder.status, "needs_context");
  const verified = await call("agent/check", { location: "between", order: "b-3502", qr });
  assert.equal(verified.status, "match");
  assert.equal(verified.preview.merchantId, "bun-quay-02");
  assert.equal(verified.preview.order, "B-3502");
});

test("Uses current invoice rather than the historical amount", async () => {
  const call = client();
  await call("bootstrap");
  const qr = payload(await call("qr?kind=invoice&order=A-4901"));
  const verified = await call("agent/check", { ...nearCom, order: "A-4901", amount: 35000, qr });
  assert.equal(verified.status, "match");
  assert.equal(verified.preview.amount, 49000);
  assert.equal(verified.amounts.length, 0);
});

test("Blocks mismatches separately and rejects unsupported or corrupted QR content", async () => {
  const call = client();
  await call("bootstrap");
  const order = "A-4901";
  for (const [kind, label] of [["wrong-payee", "Người nhận"], ["wrong-amount", "Số tiền"]]) {
    const qr = payload(await call("qr?kind=" + kind + "&order=" + order));
    const result = await call("agent/check", { ...nearCom, order, qr });
    assert.equal(result.status, "mismatch");
    assert.deepEqual(result.fields.filter(({ status }) => status === "mismatch").map((field) => field.label), [label]);
    assert.equal(result.preview, undefined);
  }
  for (const kind of ["unsupported", "bad-crc"]) {
    const qr = payload(await call("qr?kind=" + kind + "&order=" + order));
    const result = await call("agent/check", { ...nearCom, order, qr });
    assert.equal(result.status, "needs_review");
    assert.equal(result.preview, undefined);
  }
  assert.equal((await call("bootstrap")).receipts.length, 0);
});

test("Requires a trusted invoice before accepting a QR invoice amount", async () => {
  const call = client();
  await call("bootstrap");
  const qr = payload(await call("qr?kind=invoice&order=A-4901"));
  const result = await call("agent/check", { ...nearCom, qr });
  assert.equal(result.status, "needs_review");
  assert.match(result.message, /mã in trên phiếu/);
});

test("Records once under concurrent confirmations and rejects stale or foreign drafts", async () => {
  const store = memoryStore();
  const call = client(store);
  const otherBrowser = client(store);
  await call("bootstrap");
  await otherBrowser("bootstrap");
  const qr = payload(await call("qr?kind=invoice&order=C-2901"));
  const check = { location: "near-coffee", order: "C-2901", qr };
  const old = await call("agent/check", check);
  const current = await call("agent/check", check);
  const confirmation = { confirmed: true, draft: current.preview.id };
  await call("agent/confirm", { ...confirmation, draft: old.preview.id }, 409);
  await otherBrowser("agent/confirm", confirmation, 409);
  await call("agent/confirm", { ...confirmation, confirmed: false }, 400);
  const twice = await Promise.all([call("agent/confirm", confirmation), call("agent/confirm", confirmation)]);
  assert.equal(twice[0].receipt.id, twice[1].receipt.id);
  assert.equal(twice.filter((result) => result.replayed).length, 1);
  const state = await call("bootstrap");
  assert.equal(state.receipts.length, 1);
  assert.equal(state.invoices.find(({ code }) => code === "C-2901").status, "paid");
  assert.equal((await otherBrowser("bootstrap")).receipts.length, 0);
  assert.equal((await call("session/new", {})).receipts.length, 0);
});

test("Looks up a newly created cashier invoice and respects cleared history", async () => {
  const call = client();
  await call("bootstrap");
  const generated = await call("cashier/invoices", { merchant: "bun-quay-02", amount: 63000 });
  const result = await call("agent/check", { order: generated.invoice.code, qr: payload(generated) });
  assert.equal(result.preview.amount, 63000);
  await call("privacy/history", {});
  const manual = await call("agent/suggest", { merchant: "com-goc-san", history: true });
  assert.equal(manual.source, "manual");
  assert.equal(manual.amounts.length, 0);
  assert.equal((await call("bootstrap")).historyCleared, true);
  const noLocation = await call("agent/suggest", { history: true });
  assert.equal(noLocation.status, "needs_context");
});

test("Validates the synthetic QR format and compares the checksum", () => {
  const valid = demoPayload({ payee: "DEMO-PAYEE-2101" });
  assert.equal(parseQr({ payload: valid }).kind, "STATIC");
  assert.equal(parseQr({ payload: valid }).amount, null);
  assert.match(parseQr({ payload: valid.replace("2101", "2102") }).problem, /CRC/);
  assert.ok(parseQr({ payload: "QDEMO1|INVOICE|DEMO-PAYEE-2101|10000001|A-123|0000" }).problem);
});

test("Uses Gemini distance evidence and asks for input on ambiguity, disagreement or API failure", async (t) => {
  let choice = "counter_1";
  let status = 200;
  const remote = t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ choice }) }] } }],
  }, { status }));
  const call = client(memoryStore(), { GEMINI_API_KEY: "test-key", GEMINI_MODEL: "gemini-demo-test" });
  const boot = await call("bootstrap");
  assert.equal(boot.geminiConfigured, true);
  const near = { ...nearCom, qr: registered, amount: 42000 };
  const localOnly = await call("agent/suggest", { ...near, engine: "local" });
  assert.equal(localOnly.merchant.id, "com-goc-san");
  assert.ok(localOnly.trace.some((event) => event.tool === "local_ranker"));
  assert.equal(remote.mock.callCount(), 0);
  await call("agent/suggest", { ...near, engine: "invalid-mode" }, 400);
  const suggestion = await call("agent/suggest", near);
  assert.equal(suggestion.merchant.id, "com-goc-san");
  assert.ok(suggestion.trace.some((event) => event.tool === "gemini"));
  const [url, options] = remote.mock.calls[0].arguments;
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-demo-test:generateContent");
  assert.equal(options.headers["x-goog-api-key"], "test-key");
  const evidence = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
  assert.deepEqual(evidence, { accuracyM: 7, counters: [
    { id: "counter_1", distanceM: 4 }, { id: "counter_2", distanceM: 14 },
  ] });
  assert.equal((await call("agent/check", { ...near, location: "between" })).status, "needs_context");
  for (choice of ["ask", "counter_2", "unknown"]) {
    const check = await call("agent/check", near);
    assert.equal(check.status, "needs_context");
    assert.equal(check.preview, undefined);
  }
  status = 429;
  assert.equal((await call("agent/suggest", near)).status, "needs_context");
  const nextCall = remote.mock.callCount();
  let attempts = 0;
  remote.mock.mockImplementationOnce(async () => {
    attempts += 1;
    return Response.json({ error: { status: "UNAVAILABLE", message: "high demand" } }, { status: 503 });
  }, nextCall);
  remote.mock.mockImplementationOnce(async () => {
    attempts += 1;
    return Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ choice: "counter_1" }) }] } }],
    }, { status: 200 });
  }, nextCall + 1);
  const recovered = await call("agent/suggest", near);
  assert.equal(attempts, 2);
  assert.equal(recovered.merchant.id, "com-goc-san");

  const amountCallStart = remote.mock.callCount();
  remote.mock.mockImplementationOnce(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ choice: "counter_1" }) }] } }],
  }, { status: 200 }), amountCallStart);
  remote.mock.mockImplementationOnce(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ choice: "amount_2", reason: "Khung trưa hay gọi suất 42.000 ₫." }) }] } }],
  }, { status: 200 }), amountCallStart + 1);
  const geminiSuggested = await call("agent/suggest", { ...nearCom, engine: "gemini" });
  assert.equal(geminiSuggested.suggestedAmount.amount, 42000);
  assert.equal(geminiSuggested.suggestedAmount.source, "gemini");
  assert.match(geminiSuggested.suggestedAmount.reason, /42\.000/);

  remote.mock.mockImplementationOnce(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ choice: "ask", reason: "Hai mức trả gần nhau." }) }] } }],
  }, { status: 200 }), remote.mock.callCount());
  const geminiAsk = await call("agent/suggest", { merchant: "com-goc-san", history: true, engine: "gemini" });
  assert.equal(geminiAsk.suggestedAmount, null);

  const count = remote.mock.callCount();
  await call("agent/suggest", {});
  await call("agent/suggest", { ...near, merchant: "com-goc-san" });
  const order = "A-4901";
  const qr = payload(await call("qr?kind=wrong-payee&order=" + order));
  assert.equal((await call("agent/check", { ...near, order, qr })).status, "mismatch");
  const { preview } = await call("agent/check", { ...near, order });
  await call("agent/confirm", { confirmed: true, draft: preview.id });
  assert.equal(remote.mock.callCount(), count);
});

test("Parses real VietQR, EMVCo MPM, and MoMo QR payloads and compares invoice amounts", async () => {
  const call = client();
  await call("bootstrap");
  for (const item of paymentFixtures) {
    const result = await call("agent/check", { qr: { kind: "payload", payload: item.payload } });
    assert.equal(result.status, "needs_review", item.name);
    assert.equal(result.preview, undefined, item.name);
    if (item.expected === null) {
      assert.equal(result.paymentQr, undefined, item.name);
    } else {
      for (const [key, value] of Object.entries(item.expected)) {
        assert.equal(result.paymentQr[key], value, `${item.name}: ${key}`);
      }
    }
  }
  const momoLink = await call("agent/check", {
    order: "A-4901",
    qr: { kind: "payload", payload: "https://nhantien.momo.vn/0900001234?amount=49000&note=Com" },
  });
  assert.equal(momoLink.paymentQr.host, "nhantien.momo.vn");
  assert.equal(momoLink.paymentQr.recipient, "•••• 1234");
  assert.equal(momoLink.fields[0].status, "match");

  const momoMismatch = await call("agent/check", {
    order: "B-3502",
    qr: { kind: "payload", payload: "2|99|0900001234|Người nhận mẫu||0|0|49000||transfer_myqr" },
  });
  assert.equal(momoMismatch.status, "mismatch");
  assert.equal(momoMismatch.fields[0].status, "mismatch");
});

test("Issues a signed payment intent that the multi-agent workflow can allow", async () => {
  const call = client();
  await call("bootstrap");

  const issued = await call("cashier/intents", { order: "A-4901" });
  assert.match(issued.payload, /^QTF1\|/);
  assert.equal(issued.intent.order, "A-4901");
  assert.equal(issued.intent.status, "active");
  assert.equal((await call("bootstrap")).paymentIntents[0].payload, issued.payload);

  const checked = await call("agent/check", {
    order: "A-4901",
    qr: payload(issued),
  });
  assert.equal(checked.status, "match");
  assert.equal(checked.preview.intentId, issued.intent.id);
  assert.equal(checked.policy.decision, "ALLOW");
  assert.match(checked.case.id, /^TF-/);
  assert.deepEqual(checked.agentRun.map(({ agent }) => agent), [
    "QR Forensics Agent",
    "Payment Intent Agent",
    "Policy Guardian",
  ]);
  assert.equal((await call("bootstrap")).cases[0].status, "allowed");
});

test("Prevents overlapping active payment intents for one invoice", async () => {
  const call = client();
  await call("bootstrap");
  await call("cashier/intents", { order: "A-4901" });
  const duplicate = await call("cashier/intents", { order: "A-4901" }, 409);
  assert.match(duplicate.error, /Payment Intent đang còn hiệu lực/);
  const state = await call("bootstrap");
  assert.equal(state.paymentIntents.length, 1);
  assert.equal(state.cases[0].status, "issued");
});

test("Holds a tampered payment intent and records a human hold decision", async () => {
  const call = client();
  await call("bootstrap");
  const issued = await call("cashier/intents", { order: "A-4901" });
  const tampered = issued.payload.slice(0, -1) + (issued.payload.endsWith("a") ? "b" : "a");

  const held = await call("agent/check", {
    order: "A-4901",
    qr: { kind: "payload", payload: tampered },
  });
  assert.equal(held.status, "needs_review");
  assert.equal(held.preview, undefined);
  assert.equal(held.policy.decision, "HOLD");
  assert.ok(held.policy.reasonCodes.includes("INTENT_SIGNATURE_INVALID"));
  assert.equal(held.case.status, "held");

  const reviewed = await call("ops/cases/decision", { caseId: held.case.id, decision: "keep_hold" });
  assert.equal(reviewed.case.status, "reviewed");
  assert.equal(reviewed.case.events[0].type, "HOLD_REVIEWED");
});

test("Keeps a human-reviewed safety hold closed to the original signed intent", async () => {
  const call = client();
  await call("bootstrap");
  const issued = await call("cashier/intents", { order: "A-4901" });
  const tampered = issued.payload.slice(0, -1) + (issued.payload.endsWith("a") ? "b" : "a");
  const held = await call("agent/check", { order: "A-4901", qr: { kind: "payload", payload: tampered } });
  await call("ops/cases/decision", { caseId: held.case.id, decision: "keep_hold" });

  const retried = await call("agent/check", { order: "A-4901", qr: payload(issued) });
  assert.equal(retried.status, "needs_review");
  assert.equal(retried.preview, undefined);
  assert.equal(retried.policy.decision, "HOLD");
  assert.ok(retried.policy.reasonCodes.includes("CASE_REVIEWED_KEEP_HOLD"));
  assert.equal(retried.case.status, "reviewed");
  await call("cashier/intents", { order: "A-4901" }, 409);
});

test("Settles an allowed payment intent exactly once and updates its shared case", async () => {
  const call = client();
  await call("bootstrap");
  const issued = await call("cashier/intents", { order: "A-4901" });
  const checked = await call("agent/check", {
    order: "A-4901",
    qr: payload(issued),
  });

  const first = await call("agent/confirm", { confirmed: true, draft: checked.preview.id });
  const second = await call("agent/confirm", { confirmed: true, draft: checked.preview.id });
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(first.receipt.caseId, issued.case.id);

  const state = await call("bootstrap");
  assert.equal(state.paymentIntents[0].status, "consumed");
  assert.equal(state.cases[0].status, "settled");
  assert.equal(state.cases[0].events[0].type, "SETTLEMENT_CONFIRMED");
});

test("Exposes all grouped demo scenarios and verifies key new flows end to end", async () => {
  const call = client();
  const boot = await call("bootstrap");
  const byId = new Map(boot.scenarios.map((item) => [item.id, item]));
  assert.equal(boot.scenarios.length, 16);
  for (const id of [
    "no-location", "missing-slip", "wrong-slip", "damaged-qr",
    "bank-amount", "momo-mismatch", "signed-order", "signed-other", "tampered-intent",
  ]) {
    assert.ok(byId.has(id), `missing scenario ${id}`);
    assert.ok(byId.get(id).group, `missing group for ${id}`);
  }

  const momo = byId.get("momo-mismatch");
  const momoCheck = await call("agent/check", {
    order: momo.order,
    qr: { kind: "payload", payload: momo.sampleText },
  });
  assert.equal(momoCheck.status, "mismatch");
  assert.equal(momoCheck.paymentQr.format, "MoMo cá nhân (2|99)");
  assert.equal(momoCheck.fields[0].status, "mismatch");
  assert.deepEqual(momoCheck.trace.map((item) => item.tool), ["parse_qr", "compare_evidence"]);

  const bank = byId.get("bank-amount");
  const bankCheck = await call("agent/check", {
    order: bank.order,
    qr: { kind: "payload", payload: bank.sampleText },
  });
  assert.equal(bankCheck.status, "needs_review");
  assert.equal(bankCheck.fields[0].status, "match");
  assert.deepEqual(bankCheck.trace.map((item) => item.tool), ["parse_qr", "compare_evidence", "request_review"]);

  const signedOther = byId.get("signed-other");
  const issuedOther = await call("cashier/intents", { order: signedOther.intentOrder });
  const heldOther = await call("agent/check", {
    order: signedOther.order,
    qr: payload(issuedOther),
  });
  assert.equal(heldOther.policy.decision, "HOLD");
  assert.ok(heldOther.policy.reasonCodes.includes("INTENT_MISMATCH"));
  assert.equal(heldOther.fields.find((item) => item.label === "Payment Intent")?.status, "mismatch");
  assert.equal(heldOther.fields.find((item) => item.label === "Chữ ký QR")?.status, "match");

  const tamperedScenario = byId.get("tampered-intent");
  const issuedTampered = await call("cashier/intents", { order: tamperedScenario.intentOrder });
  const badPayload = issuedTampered.payload.slice(0, -1) + (issuedTampered.payload.endsWith("0") ? "1" : "0");
  const heldTampered = await call("agent/check", {
    order: tamperedScenario.order,
    qr: { kind: "payload", payload: badPayload },
  });
  assert.equal(heldTampered.policy.decision, "HOLD");
  assert.ok(heldTampered.policy.reasonCodes.includes("INTENT_SIGNATURE_INVALID"));
  assert.equal(heldTampered.fields.find((item) => item.label === "Chữ ký QR")?.status, "mismatch");
});

test("Advises safe TrustOps remediation via Gemini or local advisor and requires user confirmation", async (t) => {
  const remote = t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{
      finishReason: "STOP",
      content: {
        parts: [{
          text: JSON.stringify({
            diagnosis: "Chữ ký QR của hóa đơn B-3502 không khớp bản ghi đã phát hành.",
            proposedFix: "Giữ khóa mã lỗi hiện tại và phát hành Payment Intent mới cho B-3502.",
            followUpQuestion: "Bạn đã kiểm tra tại Bún Quầy 02 chưa và có muốn cấp QR mới cho B-3502 không?",
            recommendedAction: "reissue_intent",
          }),
        }],
      },
    }],
  }));
  const call = client(memoryStore(), { GEMINI_API_KEY: "test-key", GEMINI_MODEL: "gemini-demo-test" });
  await call("bootstrap");
  const issued = await call("cashier/intents", { order: "B-3502" });
  const tampered = issued.payload.slice(0, -1) + (issued.payload.endsWith("a") ? "b" : "a");
  const held = await call("agent/check", { order: "B-3502", qr: { kind: "payload", payload: tampered } });
  assert.equal(held.case.status, "held");

  const localAdvice = await call("ops/cases/advise", { caseId: held.case.id, engine: "local" });
  assert.equal(localAdvice.remediation.source, "local_advisor");
  assert.equal(localAdvice.remediation.authority, "advisory-only");
  assert.equal(localAdvice.remediation.recommendedAction, "reissue_intent");
  assert.ok(localAdvice.remediation.followUpQuestion.includes("B-3502"));
  assert.equal(remote.mock.callCount(), 0);

  const geminiAdvice = await call("ops/cases/advise", { caseId: held.case.id, engine: "gemini" });
  assert.equal(geminiAdvice.remediation.source, "gemini");
  assert.equal(geminiAdvice.remediation.authority, "advisory-only");
  assert.equal(geminiAdvice.remediation.recommendedAction, "reissue_intent");
  assert.ok(geminiAdvice.case.events.some((event) => event.type === "AI_REMEDIATION_PROPOSED"));
  assert.equal(remote.mock.callCount(), 1);

  await call("ops/cases/remediate", { caseId: held.case.id, action: "release_hold" }, 400);

  const remediated = await call("ops/cases/remediate", {
    caseId: held.case.id,
    action: "reissue_intent",
    note: "Đã kiểm tra quầy, cấp mã mới cho khách.",
  });
  assert.equal(remediated.case.status, "reviewed");
  assert.equal(remediated.remediation.resolution.action, "reissue_intent");
  assert.equal(remediated.remediation.resolution.note, "Đã kiểm tra quầy, cấp mã mới cho khách.");
  assert.ok(remediated.newIntent);
  assert.notEqual(remediated.newIntent.intent.id, issued.intent.id);

  // Old intent remains permanently blocked even after re-issuing a replacement intent
  const retryOld = await call("agent/check", { order: "B-3502", qr: payload(issued) });
  assert.equal(retryOld.policy.decision, "HOLD");
  assert.ok(retryOld.policy.reasonCodes.includes("CASE_REVIEWED_KEEP_HOLD"));

  // Replacement intent works end to end and settles cleanly
  const checkedNew = await call("agent/check", { order: "B-3502", qr: payload(remediated.newIntent) });
  assert.equal(checkedNew.policy.decision, "ALLOW");
  assert.ok(checkedNew.preview);
  const settled = await call("agent/confirm", { confirmed: true, draft: checkedNew.preview.id });
  assert.equal(settled.receipt.order, "B-3502");

  // Re-issuing a second time on the same case is rejected
  await call("ops/cases/remediate", { caseId: held.case.id, action: "reissue_intent" }, 409);

  // Also verify recheck_slip flow on an INTENT_MISMATCH case preserves attemptedOrder (A-3501)
  const issuedOther = await call("cashier/intents", { order: "A-4901" });
  const heldMismatch = await call("agent/check", { order: "A-3501", qr: payload(issuedOther) });
  assert.equal(heldMismatch.case.attemptedOrder, "A-3501");
  const mismatchAdvice = await call("ops/cases/advise", { caseId: heldMismatch.case.id, engine: "local" });
  assert.equal(mismatchAdvice.remediation.recommendedAction, "recheck_slip");
  assert.ok(mismatchAdvice.remediation.diagnosis.includes("A-3501"));
  const slipConfirmed = await call("ops/cases/remediate", {
    caseId: heldMismatch.case.id,
    action: "recheck_slip",
    note: "Đề nghị khách xem lại phiếu A-3501.",
  });
  assert.equal(slipConfirmed.case.status, "reviewed");
  assert.equal(slipConfirmed.openCheckoutOrder, "A-3501");
});

test("Advises safe fixes for checkout demo scenarios and preserves settled case status on replay", async (t) => {
  const remote = t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{
      finishReason: "STOP",
      content: {
        parts: [{
          text: JSON.stringify({
            diagnosis: "Số tiền trên mã MoMo (35.000 ₫) khác hóa đơn A-4901 (49.000 ₫).",
            proposedFix: "Bỏ mã QR bị lệch giá và đổi sang QR hóa đơn A-4901 từ thu ngân.",
            followUpQuestion: "Bạn muốn đổi sang QR hóa đơn A-4901 để đối chiếu lại không?",
            recommendedAction: "switch_invoice_qr",
          }),
        }],
      },
    }],
  }));
  const call = client(memoryStore(), { GEMINI_API_KEY: "test-key", GEMINI_MODEL: "gemini-demo-test" });
  await call("bootstrap");

  const momoCheck = await call("agent/check", {
    order: "A-4901",
    qr: { kind: "payload", payload: "2|99|0900001234|Người nhận mẫu||0|0|35000||transfer_myqr" },
  });
  assert.equal(momoCheck.status, "mismatch");
  assert.equal(momoCheck.fields[0].observed, "35.000 ₫");

  const localFix = await call("agent/advise-fix", {
    scenarioId: "momo-mismatch",
    status: momoCheck.status,
    message: momoCheck.message,
    order: "A-4901",
    fields: momoCheck.fields,
    paymentQr: momoCheck.paymentQr,
    engine: "local",
  });
  assert.equal(localFix.advice.source, "local_advisor");
  assert.equal(localFix.advice.recommendedAction, "switch_invoice_qr");
  assert.equal(remote.mock.callCount(), 0);

  const geminiFix = await call("agent/advise-fix", {
    scenarioId: "momo-mismatch",
    status: momoCheck.status,
    message: momoCheck.message,
    order: "A-4901",
    fields: momoCheck.fields,
    paymentQr: momoCheck.paymentQr,
    engine: "gemini",
  });
  assert.equal(geminiFix.advice.source, "gemini");
  assert.equal(geminiFix.advice.authority, "advisory-only");
  assert.equal(geminiFix.advice.recommendedAction, "switch_invoice_qr");
  assert.equal(remote.mock.callCount(), 1);

  const missingSlipFix = await call("agent/advise-fix", {
    scenarioId: "missing-slip",
    status: "needs_review",
    message: "Nhập mã in trên phiếu để agent lấy hóa đơn từ thu ngân.",
    fields: [{ label: "Mã đơn", expected: "Chờ mã trên phiếu", observed: "A-4901", status: "pending" }],
    engine: "local",
  });
  assert.equal(missingSlipFix.advice.recommendedAction, "lookup_slip");

  // Re-scanning an already-settled Payment Intent against another open order must NOT overwrite status='settled'
  const issued = await call("cashier/intents", { order: "C-2901" });
  const allowed = await call("agent/check", { order: "C-2901", qr: payload(issued) });
  await call("agent/confirm", { confirmed: true, draft: allowed.preview.id });
  const replayOnOther = await call("agent/check", { order: "A-4901", qr: payload(issued) });
  assert.equal(replayOnOther.policy.decision, "HOLD");
  assert.equal(replayOnOther.case.status, "settled");
  assert.equal(replayOnOther.case.events[0].type, "SETTLED_INTENT_REPLAY_BLOCKED");
});
