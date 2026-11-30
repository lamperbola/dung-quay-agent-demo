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
  const near = { ...nearCom, qr: registered, amount: 42000 };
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
