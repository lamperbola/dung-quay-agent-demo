import assert from "node:assert/strict";
import test from "node:test";
import { demoPayload, handle, memoryStore, parseQr } from "../server/worker.mjs";

function client(store = memoryStore()) {
  let cookie;
  return async (endpoint, input, expected = 200) => {
    const headers = cookie ? { Cookie: cookie } : {};
    if (input !== undefined) headers["Content-Type"] = "application/json";
    const request = new Request("http://127.0.0.1:8787/api/" + endpoint, {
      method: input === undefined ? "GET" : "POST",
      headers,
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const response = await handle(request, store, {});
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
