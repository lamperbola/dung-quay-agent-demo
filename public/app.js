const root = document.querySelector("#app");
  const th = new Intl.NumberFormat("vi-VN");
  const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
  const money = (value) => `${th.format(value)} ₫`;
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (key) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[key]));

  const paths = {
    wallet: '<path d="M4 6.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5a3 3 0 0 1 3-3h10"/><path d="M20 11h-5a2 2 0 0 0 0 4h5m-5-2h.1"/>',
    counter: '<path d="M4 9v11m16-11v11M3 20h18M3 9l2-5h14l2 5m-18 0c0 3 4 3 4.5 1 .4 2 4.1 2 4.5 0 .4 2 4.1 2 4.5 0 .5 2 4.5 2 4.5-1M9 20v-5h6v5"/>',
    receipt: '<path d="M6 3h12a1 1 0 0 1 1 1v17l-2.5-1.5L14 21l-2-1.5L9.5 21 7 19.5 5 21V4a1 1 0 0 1 1-1Z"/><path d="M9 8h6m-6 4h6m-6 4h3"/>',
    shield: '<path d="M12 22s7-3 7-8V5l-7-3-7 3v9c0 5 7 8 7 8Z"/><path d="m9 12 2 2 4-4"/>',
    pin: '<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/>',
    qr: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h2v2h4v4h-4m-2-2v2m4-6h2"/>',
    spark: '<path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8L12 3Zm6 11 1 2.4 2.5 1.1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1.1 1-2.4Z"/>',
    workflow: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M10 6.5h3a2 2 0 0 1 2 2V14m-8 0h5a2 2 0 0 0 2-2V10"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    alert: '<path d="M10.3 4.5a2 2 0 0 1 3.4 0L21 17a2 2 0 0 1-1.7 3H4.7A2 2 0 0 1 3 17Z"/><path d="M12 9v4m0 3h.1"/>',
    reset: '<path d="M4 10a8 8 0 1 1 1 7m-1-7V5m0 5h5"/>',
    download: '<path d="M12 3v11m-4-4 4 4 4-4M5 16v4h14v-4"/>',
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
  const pages = {
    checkout: { name: "Thanh toán", icon: "wallet" },
    cashier: { name: "Thu ngân", icon: "counter" },
    trustops: { name: "TrustOps", icon: "workflow" },
    ledger: { name: "Sổ giao dịch", icon: "receipt" },
  };
  const featuredScenario = "overlap";
  const invoiceQrSamples = [["invoice", "QR hóa đơn"], ["wrong-payee", "QR lệch người nhận (mẫu)"]];

  function preference(name, fallback) {
    try {
      return sessionStorage.getItem("dq-" + name) === null ? fallback : sessionStorage.getItem("dq-" + name) === "true";
    } catch {
      return fallback;
    }
  }

  function remember(name, value) {
    try {
      sessionStorage.setItem("dq-" + name, String(value));
    } catch {
      // The setting still applies until the page closes.
    }
  }

  function savedEngine() {
    try {
      const value = sessionStorage.getItem("dq-engine");
      return value === "local" || value === "gemini" ? value : null;
    } catch {
      return null;
    }
  }

  function resolveEngine(data) {
    if (!data?.geminiConfigured) return "local";
    return savedEngine() ?? "gemini";
  }

  const state = {
    page: "checkout", data: null, scenarioId: featuredScenario, mode: "sample", stage: 1,
    location: null, manual: "", order: "", orderInput: "", amount: "", amountAuto: false,
    locationAllowed: preference("location", true), historyAllowed: preference("history", true),
    engine: "local",
    suggestion: null, sample: null, invoiceQrSample: "invoice", uploaded: null, pastedQr: "", result: null, receipt: null,
    lastDraft: null, receiptCount: 0, replayed: false, lastInvoice: null, lastIntent: null, activeIntent: null,
    selectedCaseId: "", remediationNote: "", fixAdvice: null, fixPausedMessage: "", trace: [], traceOpen: true, error: "", running: false,
  };

  function scenario() {
    return state.data.scenarios.find((item) => item.id === state.scenarioId);
  }

  function exampleInvoice() {
    const code = scenario()?.expectedOrder;
    return state.data.invoices.find((invoice) => invoice.code === code);
  }

  function canCompareInvoiceSamples() {
    const example = exampleInvoice();
    return Boolean(state.scenarioId === featuredScenario && example && state.suggestion?.invoice?.code === example.code);
  }

  function paidInvoice() {
    const codes = [state.order, scenario()?.intentOrder].filter(Boolean);
    return state.data.invoices.find((invoice) => codes.includes(invoice.code) && invoice.status !== "open");
  }

  async function api(path, payload) {
    const options = payload === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    };
    let response;
    try {
      response = await fetch("/api/" + path, options);
    } catch {
      throw new Error("Chưa kết nối được với API agent. Hãy thử lại.");
    }
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(body?.error || "Máy chủ demo chưa sẵn sàng.");
    return body;
  }

  function input() {
    return {
      location: state.locationAllowed ? state.location : null,
      merchant: state.manual || null,
      order: state.order,
      history: state.historyAllowed && !state.data.historyCleared,
      engine: state.engine,
    };
  }

  function sampleRequest(kind, merchant, order) {
    const params = new URLSearchParams({ kind });
    if (merchant) params.set("merchant", merchant);
    if (order) params.set("order", order);
    return api("qr?" + params.toString());
  }

  async function loadSample() {
    state.sample = null;
    if (state.suggestion?.status !== "identified") return;
    const { merchant, invoice } = state.suggestion;
    let kind = canCompareInvoiceSamples() ? state.invoiceQrSample : (scenario()?.sample ?? "invoice");
    const qrOrder = scenario()?.sampleOrder || invoice?.code;
    if (!qrOrder && ["invoice", "wrong-payee", "wrong-amount", "bad-crc"].includes(kind)) kind = "registered";
    state.sample = { ...await sampleRequest(kind, merchant.id, qrOrder), kind };
  }

  function editPayment() {
    state.stage = 1;
    state.result = null;
    state.fixAdvice = null;
    state.fixPausedMessage = "";
    state.receipt = null;
    state.lastDraft = null;
    state.replayed = false;
  }

  async function suggest() {
    const previous = state.suggestion?.merchant?.id;
    editPayment();
    state.suggestion = await api("agent/suggest", input());
    state.trace = state.suggestion.trace;
    if (state.suggestion.invoice) {
      state.amount = "";
      state.amountAuto = false;
    } else if (state.suggestion.merchant?.id !== previous || !state.amount || state.amountAuto) {
      const proposed = state.suggestion.suggestedAmount?.amount;
      state.amount = proposed ? String(proposed) : "";
      state.amountAuto = Boolean(proposed);
    }
    await loadSample();
  }

  async function chooseScenario(id) {
    const choice = state.data.scenarios.find((item) => item.id === id);
    if (!choice) return;
    state.scenarioId = id;
    state.location = choice.location;
    state.mode = choice.sampleText ? "text" : choice.intentOrder ? "intent" : "sample";
    state.pastedQr = choice.sampleText || "";
    state.invoiceQrSample = "invoice";
    state.manual = choice.merchant || "";
    state.order = choice.order || "";
    state.orderInput = state.order;
    state.amount = "";
    state.amountAuto = false;
    state.uploaded = null;
    state.activeIntent = null;
    await suggest();
  }

  async function openInvoice(code) {
    state.data = await api("bootstrap");
    const invoice = state.data.invoices.find((item) => item.code === code);
    if (!invoice || invoice.status !== "open") {
      state.page = "checkout";
      state.error = invoice
        ? `Hóa đơn ${code} đã được thanh toán trong phiên này.`
        : `Không tìm thấy hóa đơn ${code} trong phiên hiện tại.`;
      return;
    }
    state.page = "checkout";
    state.scenarioId = null;
    state.manual = invoice.shop;
    state.order = invoice.code;
    state.orderInput = invoice.code;
    state.mode = "sample";
    state.invoiceQrSample = "invoice";
    state.uploaded = null;
    state.activeIntent = null;
    await suggest();
  }

  function intentRecord(value) {
    return value?.intent ?? value;
  }

  function caseForIntent(value) {
    const intent = intentRecord(value);
    return state.data.cases.find((item) => item.intentId === intent?.id) ?? value?.case ?? null;
  }

  function currentIntent(value) {
    const initial = intentRecord(value);
    const intent = state.data.paymentIntents.find((item) => item.id === initial?.id) ?? initial;
    const caseRecord = caseForIntent({ ...(value ?? {}), intent });
    return intent ? {
      intent,
      case: caseRecord,
      payload: value?.payload ?? intent.payload,
      title: value?.title ?? `Payment Intent ${intent.order}`,
    } : null;
  }

  async function issuePaymentIntent(order) {
    const issued = await api("cashier/intents", { order });
    state.data = await api("bootstrap");
    state.lastIntent = currentIntent(issued);
  }

  async function loadScenarioIntent() {
    const currentScenario = scenario();
    const order = currentScenario?.intentOrder;
    if (!order) return;
    state.data = await api("bootstrap");
    const validForOrder = state.data.paymentIntents
      .filter((item) => item.order === order && ["active", "held"].includes(item.status) && item.expiresAt > Date.now());
    const existing = validForOrder.slice().reverse().find((item) => item.status === "active")
      ?? validForOrder[validForOrder.length - 1]
      ?? null;
    if (!existing) await issuePaymentIntent(order);
    const active = existing ? currentIntent(existing) : state.lastIntent;
    if (active && currentScenario.tamperSignature) {
      const flipped = active.payload.endsWith("0") ? "1" : "0";
      state.activeIntent = {
        ...active,
        payload: active.payload.slice(0, -1) + flipped,
        title: `Payment Intent ${active.intent.order} (chữ ký bị sửa)`,
        tampered: true,
      };
    } else {
      state.activeIntent = active;
    }
    state.mode = "intent";
  }

  async function launchIntent(value) {
    const active = currentIntent(value);
    const invoice = state.data.invoices.find((item) => item.code === active?.intent.order);
    if (!active || active.intent.status !== "active" || active.intent.expiresAt <= Date.now() || !invoice || invoice.status !== "open") {
      throw new Error("Payment Intent này không còn dùng được trong phiên demo.");
    }
    state.page = "checkout";
    state.scenarioId = null;
    state.manual = invoice.shop;
    state.order = invoice.code;
    state.orderInput = invoice.code;
    state.mode = "intent";
    state.activeIntent = active;
    state.uploaded = null;
    state.pastedQr = "";
    await suggest();
  }

  function qrImage(payload) {
    const matrix = window.qrcode(0, "M");
    matrix.addData(payload);
    matrix.make();
    return matrix.createDataURL(5, 18);
  }

  async function readPhoto(file) {
    if (!file || file.size > 8 * 1024 * 1024 || !/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(file.type)) {
      throw new Error("Chọn ảnh PNG, JPEG, GIF, WebP hoặc BMP dưới 8 MB.");
    }
    state.uploaded = null;
    let image;
    try {
      image = await createImageBitmap(file);
    } catch {
      state.uploaded = { kind: "undecodable", name: "Chưa đọc được ảnh QR" };
      return;
    }
    try {
      if (image.width * image.height > 36_000_000) throw new Error("Ảnh vượt quá 36 megapixel.");
      const decodeAt = (maxDim) => {
        const scale = Math.min(1, maxDim / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        return window.jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" });
      };
      const code = decodeAt(1400) || (Math.max(image.width, image.height) > 1400 ? decodeAt(2400) : null);
      const text = code?.data?.trim() || "";
      if (!text) state.uploaded = { kind: "undecodable", name: "Chưa tìm thấy QR trong ảnh" };
      else if (/^(?:00|2\|99\||https:\/\/(?:(?:test-)?payment|nhantien|me)\.momo\.vn\/|QDEMO1\||QTF1\|)/i.test(text)
          && new TextEncoder().encode(text).length <= 2953) {
        state.uploaded = { kind: "payload", payload: text,
          name: text.startsWith("QTF1|") ? "Đã đọc Payment Intent QR từ ảnh"
            : text.startsWith("QDEMO1|") ? "Đã đọc QR mô phỏng từ ảnh" : "Đã đọc QR thanh toán từ ảnh" };
      } else state.uploaded = { kind: "unsupported", name: "Định dạng QR chưa hỗ trợ" };
    } finally {
      image?.close();
    }
  }

  async function adviseCheckoutFix() {
    const result = state.result;
    if (!result || !["mismatch", "needs_review"].includes(result.status)) {
      state.fixAdvice = null;
      return;
    }
    const response = await api("agent/advise-fix", {
      scenarioId: state.scenarioId,
      status: result.status,
      message: result.message || result.prompt || "",
      order: result.invoice?.code || state.order || "",
      merchantId: result.merchant?.id || state.suggestion?.merchant?.id || null,
      fields: result.fields || [],
      paymentQr: result.paymentQr || null,
      policy: result.policy || null,
      hasCase: Boolean(result.case),
      engine: state.engine,
    });
    state.fixAdvice = response.advice;
  }

  async function applyCheckoutFix(actionId, orderCode = "") {
    if (actionId === "open_trustops") {
      state.page = "trustops";
      if (state.result?.case?.id) state.selectedCaseId = state.result.case.id;
      state.data = await api("bootstrap");
      const selected = selectedTrustOpsCase();
      if (isHoldCase(selected) && !selected.remediation) await adviseCase(selected.id);
      return;
    }
    if (actionId === "lookup_slip" && orderCode) {
      state.order = orderCode;
      state.orderInput = orderCode;
      state.manual = "";
      await suggest();
      await check();
      return;
    }
    if (actionId === "switch_invoice_qr" && orderCode) {
      state.order = orderCode;
      state.orderInput = orderCode;
      state.mode = "sample";
      state.invoiceQrSample = "invoice";
      state.uploaded = null;
      state.pastedQr = "";
      state.activeIntent = null;
      await suggest();
      const merchantId = state.suggestion?.merchant?.id || state.data.invoices.find((item) => item.code === orderCode)?.shop;
      state.sample = { ...await sampleRequest("invoice", merchantId, orderCode), kind: "invoice" };
      await check();
      return;
    }
    if (actionId === "enter_amount") {
      editPayment();
      return;
    }
    if (actionId === "verify_external") {
      state.fixPausedMessage = "Đã ghi nhận tạm dừng — hãy đối chiếu trực tiếp tên chủ tài khoản nhận tiền với thu ngân trên ứng dụng ngân hàng hoặc MoMo.";
      return;
    }
    await suggest();
  }

  async function check() {
    const pasted = state.pastedQr.trim();
    const qr = state.mode === "intent" ? (state.activeIntent ? { kind: "payload", payload: state.activeIntent.payload } : null)
      : state.mode === "photo" ? state.uploaded
      : state.mode === "text" ? (pasted ? { kind: "payload", payload: pasted } : null)
      : state.sample ? { kind: "payload", payload: state.sample.payload } : null;
    if (!qr) throw new Error("Chọn mã mẫu, tải ảnh hoặc dán chuỗi QR để kiểm tra.");
    const rawAmount = state.amount.trim();
    let amount = null;
    if (rawAmount !== "") {
      const parsedAmount = Number(rawAmount);
      if (!Number.isInteger(parsedAmount) || parsedAmount < 1 || parsedAmount > 10_000_000) {
        throw new Error("Số tiền cần là số nguyên dương tối đa 10.000.000 ₫.");
      }
      amount = parsedAmount;
    }
    state.fixAdvice = null;
    state.fixPausedMessage = "";
    const checked = await api("agent/check", { ...input(), amount, qr });
    state.trace = checked.trace;
    if (checked.status === "needs_context") {
      state.suggestion = checked;
      state.result = null;
      state.stage = 1;
      state.data = await api("bootstrap");
      state.error = checked.prompt || "Chưa xác định được quầy hoặc hóa đơn. Kiểm tra lại mã trên phiếu.";
      return;
    }
    state.result = checked;
    if (checked.case) {
      state.selectedCaseId = checked.case.id;
      state.data = await api("bootstrap");
    }
    state.stage = 2;
    if (["mismatch", "needs_review"].includes(state.result.status)) {
      try {
        await adviseCheckoutFix();
      } catch {
        state.fixAdvice = null;
      }
    }
  }

  async function capture(draft) {
    const result = await api("agent/confirm", { confirmed: true, draft });
    state.receipt = result.receipt;
    state.lastDraft = draft;
    state.replayed = result.replayed;
    state.trace = [...state.trace.filter(({ tool }) => tool !== "record_once"), ...result.trace];
    state.data = await api("bootstrap");
    state.receiptCount = state.data.receipts.length;
    state.stage = 3;
  }

  function nav() {
    return Object.entries(pages).map(([key, page]) => `
      <button type="button" data-action="nav" data-value="${key}" ${state.page === key ? 'aria-current="page"' : ""}>
        ${icon(page.icon)} <span>${page.name}</span>
        ${key === "ledger" && state.data.receipts.length ? `<span class="count">${state.data.receipts.length}</span>` : ""}
      </button>`).join("");
  }

  function hero(title, subtitle, showScenario = false) {
    return `<section class="hero${showScenario ? " checkout-hero" : " solo"}">
      <div><h1>${title}</h1><p>${subtitle}</p></div>
      ${showScenario ? `<div class="scenario-control">
        <label for="scenario">Kịch bản demo</label>
        <select id="scenario" ${state.running ? "disabled" : ""}>
          ${state.scenarioId ? "" : '<option value="" selected>Hóa đơn từ thu ngân</option>'}
          ${[...new Set(state.data.scenarios.map((item) => item.group))].map((group) =>
            `<optgroup label="${escape(group)}">${state.data.scenarios.filter((item) => item.group === group).map((item) =>
              `<option value="${escape(item.id)}" ${item.id === state.scenarioId ? "selected" : ""}>${escape(item.name)}</option>`).join("")}</optgroup>`).join("")}
        </select>
      </div>` : ""}
    </section>`;
  }

  function steps() {
    return `<ol class="steps" aria-label="Tiến độ thanh toán">
      ${["Tìm đúng quầy", "Đối chiếu QR", "Xác nhận"].map((name, index) => {
        const step = index + 1;
        const active = state.stage === step;
        return `<li class="${active ? "active" : state.stage > step ? "done" : ""}" ${active ? 'aria-current="step"' : ""}>
          <span class="step-dot" aria-hidden="true">${state.stage > step ? icon("check") : step}</span><span>${name}</span>
        </li>`;
      }).join("")}
    </ol>`;
  }

  function traceTone(item) {
    const msg = item.message || "";
    if (item.tool === "compare_evidence") return /lệch/i.test(msg) ? "bad" : "good";
    if (item.tool === "policy_guardian") return msg.startsWith("HOLD") ? "warn" : "good";
    if (item.tool === "payment_intent") return /chưa đủ căn cứ/i.test(msg) ? "bad" : "good";
    if (["request_context", "request_amount", "request_review"].includes(item.tool)) return "warn";
    if (item.tool === "parse_qr" && /lỗi|chưa|ngoài|không khớp/i.test(msg)) return "warn";
    if (item.tool === "suggest_amount") return /hỏi số tiền/i.test(item.title || "") ? "warn" : "good";
    if (["create_preview", "record_once"].includes(item.tool)) return "good";
    return "neutral";
  }

  function activity() {
    return `<details class="card activity" data-trace-panel="true"${state.traceOpen ? " open" : ""}><summary>Nhật ký xử lý <span>(${state.trace.length} bước)</span></summary>
      ${state.trace.length ? `<ol class="timeline" aria-live="polite">
        ${state.trace.map((item) => `<li class="trace-${traceTone(item)}"><div class="trace-head"><strong>${escape(item.title)}</strong>${item.tool ? `<code class="tool-badge">${escape(item.tool)}</code>` : ""}</div><p>${escape(item.message)}</p></li>`).join("")}
      </ol>` : '<p class="empty" aria-live="polite">Đang tìm dữ liệu của quầy…</p>'}
    </details>`;
  }

  function agentPipeline(context, trace) {
    const shop = context.merchant || state.suggestion?.merchant;
    const source = context.source || state.suggestion?.source;
    const invoice = context.invoice || state.suggestion?.invoice;
    const step1 = context.status === "needs_context"
      ? { tone: "warn", detail: paidInvoice() ? "Phiếu đã thanh toán" : "Hỏi thêm căn cứ" }
      : shop
        ? { tone: "good", detail: ({ ranked: "Đề xuất theo vị trí", manual: "Khách chọn quầy", invoice: "Khớp phiếu thu ngân" })[source] || shop.name }
        : { tone: "neutral", detail: "Chưa xác định quầy" };
    const suggestedAmt = context.suggestedAmount || state.suggestion?.suggestedAmount;
    const step2 = invoice
      ? { tone: "good", detail: `Hóa đơn ${invoice.code}` }
      : state.result && trace.some((item) => item.tool === "request_context")
        ? { tone: "warn", detail: "Thiếu phiếu thu ngân" }
        : state.result && trace.some((item) => item.tool === "request_amount")
          ? { tone: "warn", detail: "Chờ nhập số tiền" }
          : suggestedAmt
            ? { tone: "good", detail: `Đề xuất ${money(suggestedAmt.amount)}` }
            : shop
              ? { tone: "good", detail: "Hồ sơ quầy (QR tĩnh)" }
              : { tone: "neutral", detail: "Chờ xác định quầy" };
    const step3 = !state.result
      ? { tone: "neutral", detail: "Chờ kiểm tra QR" }
      : state.result.status === "match"
        ? { tone: "good", detail: "Khớp dữ liệu đối chiếu" }
        : state.result.status === "mismatch"
          ? { tone: "bad", detail: "Phát hiện lệch dữ liệu" }
          : state.result.policy?.decision === "HOLD"
            ? {
              tone: "warn",
              detail: state.result.policy.reasonCodes?.includes("INTENT_SIGNATURE_INVALID") ? "Chữ ký QR không hợp lệ"
                : state.result.policy.reasonCodes?.includes("INTENT_MISMATCH") ? "Khác hóa đơn đang trả"
                : state.result.policy.reasonCodes?.includes("INTENT_EXPIRED") ? "QR đã hết hạn"
                : "Yêu cầu đã ký bị tạm giữ",
            }
            : state.result.paymentQr
              ? { tone: "warn", detail: `Đã đọc ${state.result.paymentQr.format}` }
              : { tone: "warn", detail: "Dừng ở bước kiểm tra QR" };
    const step4 = state.receipt
      ? { tone: "good", detail: state.replayed ? "Chặn ghi trùng" : "Đã ghi sổ mô phỏng" }
      : state.result?.preview
        ? { tone: "active", detail: "Chờ khách xác nhận" }
        : state.result?.policy?.decision === "HOLD"
          ? { tone: "warn", detail: "Policy Guardian: HOLD" }
          : state.result?.status === "mismatch"
            ? { tone: "bad", detail: "Chặn trước xác nhận" }
            : state.result
              ? { tone: "warn", detail: "Chưa mở bản xem trước" }
              : { tone: "neutral", detail: "Chưa đến bước duyệt" };
    const stages = [
      ["1. Xác định quầy", step1],
      ["2. Hồ sơ & hóa đơn", step2],
      ["3. Đọc & đối chiếu QR", step3],
      ["4. Kiểm soát & duyệt", step4],
    ];
    return `<ol class="agent-pipeline" aria-label="Quy trình xử lý của agent">
      ${stages.map(([label, stage]) => `<li class="pipe-step ${stage.tone}">
        <span class="pipe-label">${escape(label)}</span>
        <strong>${escape(stage.detail)}</strong>
      </li>`).join("")}
    </ol>`;
  }

  function agentDecision() {
    const context = state.result ?? state.suggestion;
    if (!context) return "";
    const trace = context.trace ?? [];
    const signals = [];
    if (trace.some((step) => step.tool === "nearby_merchants")) {
      const location = state.data.locations.find((item) => item.id === state.location);
      if (location) signals.push(location.name + " · ±" + location.accuracy + " m");
    }
    if (context.source === "manual") signals.push("Quầy bạn chọn · " + context.merchant.name);
    if (context.invoice) signals.push("Phiếu " + context.invoice.code + " · " + money(context.invoice.amount));
    if (context.amounts?.length) signals.push("Lịch sử mẫu · " + context.amounts.map((item) => money(item.amount)).join(", "));
    if (context.suggestedAmount) {
      signals.push(`Đề xuất số tiền · ${money(context.suggestedAmount.amount)} (${context.suggestedAmount.source === "gemini" ? "Gemini" : "Cục bộ"})`);
    }
    if (context.paymentQr) signals.push(context.paymentQr.format + (context.paymentQr.crc ? " · CRC khớp" : ""));
    if (!context.invoice && state.result?.fields?.length && context.paymentQr && state.order) signals.push("Phiếu " + state.order);
    if (context.agentRun?.length && state.activeIntent) {
      signals.push((state.activeIntent.tampered ? "QR đã sửa chữ ký · " : "QR đã phát hành · ") + state.activeIntent.intent.order);
    }
    if (!signals.length) {
      const lookup = trace.find((item) => ["lookup_invoice", "parse_qr", "request_context"].includes(item.tool));
      signals.push(lookup?.message || "Chưa có quầy hoặc mã trên phiếu.");
    }

    let title, reason, next, tone;
    const paid = paidInvoice();
    if (state.receipt) {
      title = state.replayed ? "Đã nhận diện lần gửi lại" : "Đã ghi nhận xác nhận";
      reason = "Sổ giao dịch ghi nhận " + state.receipt.id + " · " + money(state.receipt.amount) + ".";
      next = "Mở sổ giao dịch để xem biên nhận."; tone = "good";
    } else if (paid) {
      title = "Hóa đơn " + paid.code + " đã thanh toán";
      reason = "Kịch bản này cần hóa đơn ở trạng thái chờ thanh toán. Giao dịch trước vẫn nằm trong sổ.";
      next = "Bấm Phiên demo mới để chạy lại kịch bản với bộ hóa đơn mới."; tone = "warn";
    } else if (context.preview) {
      title = "Chờ bạn xác nhận";
      reason = context.message;
      next = "Đọc người nhận và số tiền trên bản xem trước rồi quyết định."; tone = "good";
    } else if (context.policy?.decision === "HOLD") {
      title = "Tạm giữ giao dịch";
      reason = policyReasons(context.policy);
      next = context.case ? "Mở hồ sơ TrustOps để xem bằng chứng." : "Kiểm tra lại mã do thu ngân phát hành."; tone = "warn";
    } else if (context.status === "mismatch") {
      title = "Dừng trước xác nhận";
      reason = context.message;
      next = "Đối chiếu dòng bị đánh dấu với thu ngân và quét lại QR."; tone = "bad";
    } else if (context.status === "identified") {
      const amt = context.suggestedAmount;
      title = (context.source === "ranked" ? "Đề xuất " : "Đã xác định ") + context.merchant.name
        + (amt ? " · " + money(amt.amount) : "");
      reason = amt ? amt.reason
        : { ranked: "Vị trí đủ rõ để đề xuất quầy.", manual: "Dùng hồ sơ của quầy bạn vừa chọn.", invoice: "Mã trên phiếu khớp hóa đơn của thu ngân." }[context.source];
      next = state.mode === "intent" && !state.activeIntent ? "Lấy QR từ thu ngân rồi bấm Kiểm tra QR." :
        context.invoice ? "Kiểm tra QR với hồ sơ quầy và hóa đơn." :
        amt ? `Kiểm tra mức ${money(amt.amount)} đã điền sẵn (có thể sửa) rồi bấm Kiểm tra QR.` : "Kiểm tra QR và chọn số tiền của lần mua."; tone = "neutral";
    } else {
      title = context.status === "needs_context" ? "Cần xác định quầy" : "Cần xác minh thêm";
      reason = context.prompt || context.message;
      next = context.paymentQr ? "Kiểm tra chủ tài khoản trong ứng dụng thanh toán." :
        context.status === "needs_context" ? "Tra mã trên phiếu hoặc chọn quầy." :
        trace.some((item) => item.tool === "request_amount") ? "Chọn hoặc nhập số tiền rồi kiểm tra lại." :
        trace.some((item) => item.tool === "request_context") ? "Tra phiếu thu ngân rồi kiểm tra lại QR." : "Kiểm tra lại mã tại quầy."; tone = "warn";
    }
    const engine = context.policy ? "TrustFlow Policy" :
      (trace.some((item) => item.tool === "gemini") || context.suggestedAmount?.source === "gemini") ? "Tham khảo Gemini" :
      (trace.some((item) => item.tool === "local_ranker") || context.suggestedAmount?.source === "local_ranker") ? "Xếp hạng cục bộ" : "";
    return `<section class="agent-decision ${tone}" aria-labelledby="decision-heading">
      <div class="decision-head">${icon("workflow")}<h2 id="decision-heading">Agent xử lý thế nào?</h2>
        ${engine ? `<span class="tag neutral">${escape(engine)}</span>` : ""}</div>
      ${agentPipeline(context, trace)}
      <div class="decision-grid"><div><h3>Căn cứ đã dùng</h3><ul>${signals.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></div>
        <div class="decision-verdict"><h3>Quyết định hiện tại</h3><strong>${escape(title)}</strong><p>${escape(reason)}</p></div>
        <div><h3>Bước tiếp theo</h3><p>${escape(next)}</p></div></div></section>`;
  }

  function agentRun(run = state.result?.agentRun, caseRecord = state.result?.case, compact = false) {
    if (!run?.length) return "";
    const status = { passed: "good", held: "warn", blocked: "bad" };
    const titleId = `agent-run-${caseRecord?.id ?? "current"}`;
    return `<section class="${compact ? "agent-run compact-agent-run" : "card agent-run"}" aria-labelledby="${titleId}">
      <div class="card-title"><div>${icon("workflow")} <h2 id="${titleId}">Agent Run</h2></div>
        ${caseRecord?.id ? `<span class="tag neutral">${escape(caseRecord.id)}</span>` : ""}</div>
      <p class="subtext">Mỗi agent có quyền hạn riêng; Policy Guardian chỉ có thể giữ luồng, không thể tự giải phóng giao dịch.</p>
      <ol class="agent-list">
        ${run.map((item) => `<li class="agent-item ${status[item.status] ?? "warn"}">
          <div class="agent-item-head"><strong>${escape(item.agent)}</strong><span class="tag ${status[item.status] ?? "neutral"}">${escape(item.status)}</span></div>
          <p>${escape(item.summary)}</p>
          <div class="agent-meta"><span>${escape(item.source)}</span><span>${escape(item.authority)}</span></div>
          ${item.evidenceIds?.length ? `<div class="agent-evidence">Evidence: ${item.evidenceIds.map(escape).join(" · ")}</div>` : ""}
        </li>`).join("")}
      </ol>
    </section>`;
  }

  function policyDecision(result = state.result) {
    if (!result?.policy) return "";
    const allowed = result.policy.decision === "ALLOW";
    const reasons = policyReasons(result.policy);
    return `<section class="policy-card ${allowed ? "good" : "warn"}" aria-label="Quyết định Policy Guardian">
      <span class="evidence-icon" aria-hidden="true">${icon(allowed ? "shield" : "alert")}</span>
      <div><span class="policy-kicker">Policy Guardian · ${escape(result.policy.version)}</span>
        <strong>${escape(result.policy.decision)}</strong>
        <p>${escape(reasons)}. ${allowed ? "Chỉ tạo bản xem trước; khách vẫn phải xác nhận." : "Không có tác nhân nào được phép tự giải phóng giao dịch."}</p>
      </div>
    </section>`;
  }

  function policyReasons(policy) {
    const labels = {
      INTENT_NOT_FOUND: "Chưa tìm thấy yêu cầu thanh toán", CASE_NOT_FOUND: "Thiếu hồ sơ kiểm tra",
      INTENT_SIGNATURE_INVALID: "Chữ ký QR không hợp lệ", INTENT_HELD: "Yêu cầu đang bị giữ",
      INTENT_NOT_ACTIVE: "Yêu cầu đã ngừng hiệu lực", CASE_REVIEWED_KEEP_HOLD: "TrustOps đã quyết định tiếp tục giữ",
      INTENT_EXPIRED: "QR đã hết hạn", INVOICE_REQUIRED: "Thiếu hóa đơn thu ngân",
      INTENT_MISMATCH: "Thông tin trên yêu cầu đã ký khác hóa đơn đang thanh toán",
    };
    return policy.reasonCodes?.map((code) => labels[code] ?? code).join(". ") || "Chữ ký, hóa đơn và hồ sơ quầy khớp nhau";
  }

  function paymentEvidence() {
    const result = state.result;
    const context = result ?? state.suggestion;
    const shop = context?.merchant;
    const invoice = context?.invoice;
    if (result?.paymentQr) {
      const bad = result.status === "mismatch";
      return `<section class="card evidence-card" aria-labelledby="evidence-title">
        <div class="card-title">${icon("shield")} <h2 id="evidence-title">Căn cứ thanh toán</h2></div>
        <div class="evidence-row ${bad ? "bad" : "warn"}">
          <span class="evidence-icon" aria-hidden="true">${icon("alert")}</span>
          <div><h3>${escape(result.paymentQr.format)}</h3>
            <strong>${bad ? "Lệch số tiền so với hóa đơn mẫu" : "Chưa liên kết tài khoản nhận tiền thật"}</strong>
            <p>${bad ? "Agent đã đối chiếu số tiền trong QR với hóa đơn và chặn trước xác nhận." : "Hồ sơ demo chưa liên kết với tài khoản ngân hàng hoặc ví MoMo thật của quầy."}</p>
          </div>
        </div>
      </section>`;
    }
    const tone = result?.status === "match" ? "good" : result?.status === "mismatch" ? "bad" : result ? "warn" : "";
    const mismatch = result?.fields?.filter((row) => row.status === "mismatch") ?? [];
    const qrStatus = {
      good: invoice ? "Khớp hồ sơ quầy và hóa đơn" : "Khớp người nhận với hồ sơ quầy",
      bad: "Lệch " + mismatch.map((row) => row.label.toLowerCase()).join(", "),
      warn: "Cần xác minh thêm",
    }[tone] ?? (shop ? "Chờ đối chiếu mã QR" : "Chờ xác định quầy");
    return `<section class="card evidence-card" aria-labelledby="evidence-title">
      <div class="card-title">${icon("shield")} <h2 id="evidence-title">Căn cứ thanh toán</h2></div>
      <div class="evidence-row">
        <span class="evidence-icon" aria-hidden="true">${icon("pin")}</span>
        <div><h3>Quầy và số tiền</h3>
          <strong>${escape(shop?.name ?? "Chờ thông tin từ khách")}</strong>
          <p>${invoice ? `Hóa đơn ${escape(invoice.code)} · ${money(invoice.amount)}`
            : shop ? (context.suggestedAmount ? `Đề xuất ${money(context.suggestedAmount.amount)} (${context.suggestedAmount.source === "gemini" ? "Gemini" : "cục bộ"}) · Khách có thể sửa.`
              : context.amounts.length ? "Chọn mức từng trả hoặc nhập số tiền." : "Nhập số tiền của lần mua này.")
            : "Dùng mã trên phiếu hoặc chọn đúng quầy."}</p>
        </div>
      </div>
      <div class="evidence-row ${tone}">
        <span class="evidence-icon" aria-hidden="true">${icon(tone === "bad" || tone === "warn" ? "alert" : "qr")}</span>
        <div><h3>Kiểm tra QR</h3>
          <strong>${escape(qrStatus)}</strong>
          ${!result ? "<p>So người nhận với hồ sơ quầy và số tiền khi có hóa đơn.</p>" : ""}
        </div>
      </div>
    </section>`;
  }

  function shopCard(shop, { pick = false, tag, amount } = {}) {
    return `<div class="shop${amount ? " shop-with-price" : ""}">
      <div class="shop-identity">
        <div class="avatar ${escape(shop.tone)}" aria-hidden="true">${escape(shop.initials)}</div>
        <div><strong>${escape(shop.name)}</strong><p>${escape(shop.counter)} · ${escape(shop.category)}</p></div>
      </div>
      <div class="shop-actions">
        ${amount ? `<span class="shop-price">${money(amount)}</span>` : ""}
        ${tag ? `<span class="tag">${escape(tag)}</span><button class="btn link compact" type="button" data-action="pick-manual">Đổi quầy</button>` : ""}
        ${pick ? `<button class="btn compact" type="button" data-action="choose-merchant" data-value="${escape(shop.id)}" aria-label="Chọn ${escape(shop.name)}">Chọn</button>` : ""}
      </div>
    </div>`;
  }

  function cashierSlip(invoice) {
    const open = invoice.status === "open";
    return `<div class="demo-slip">
      <div class="slip-details">${icon("receipt")}
        <div><span>${open ? "Phiếu thu ngân mẫu" : "Phiếu mẫu đã xác nhận"}</span><strong>${escape(invoice.code)}</strong></div>
      </div>
      <button class="btn primary compact" type="button" data-action="${open ? "use-example-order" : "new-session"}" ${state.running ? "disabled" : ""}>${open ? "Tra mã trên phiếu" : "Phiên demo mới"}</button>
    </div>`;
  }

  function qrBlock() {
    const uploaded = state.uploaded;
    const intentPicture = state.mode === "intent" && state.activeIntent ? qrImage(state.activeIntent.payload) : null;
    const picture = intentPicture || (state.mode === "sample" && state.sample ? qrImage(state.sample.payload) : null);
    const modes = [
      ...(state.activeIntent || scenario()?.intentOrder ? [["intent", "QR có chữ ký"]] : []),
      ["sample", "Mã mẫu"], ["photo", "Tải ảnh QR"], ["text", "Dán mã QR"],
    ];
    return `<section class="qr-section" aria-label="Mã QR">
      <div class="qr-head">
        <h3>Mã QR</h3>
        <div class="actions">
          ${modes.map(([mode, label]) => `<button type="button" class="btn compact${state.mode === mode ? " is-active" : ""}" aria-pressed="${state.mode === mode}" data-action="qr-mode" data-value="${mode}">${label}</button>`).join("")}
        </div>
      </div>
      ${state.mode === "sample" && canCompareInvoiceSamples() ? `<label class="control sample-choice" for="invoice-qr-sample">QR mẫu trên cùng hóa đơn
        <select id="invoice-qr-sample" ${state.running ? "disabled" : ""}>
          ${invoiceQrSamples.map(([kind, label]) => `<option value="${kind}" ${state.invoiceQrSample === kind ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </label>` : ""}
      ${state.mode === "intent" && !state.activeIntent && scenario()?.intentOrder && !paidInvoice() ? `<div class="demo-slip">
        <div class="slip-details">${icon("receipt")}<span>QR của hóa đơn <strong>${escape(scenario().intentOrder)}</strong></span></div>
        <button type="button" class="btn primary compact" data-action="load-scenario-intent">Lấy QR từ thu ngân</button>
      </div>` : state.mode === "photo" ? `<div class="file-zone">
        <label for="qr-photo">${uploaded ? escape(uploaded.name) : "Chọn ảnh chứa mã QR"}</label>
        <input id="qr-photo" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" ${state.running ? "disabled" : ""}>
        <p>Chọn ảnh VietQR, QR EMVCo, MoMo, QR demo hoặc Payment Intent. Ảnh được đọc trên thiết bị trước khi gửi payload tới máy chủ demo.</p>
      </div>` : state.mode === "text" ? `<div class="file-zone">
        <label for="qr-text">Chuỗi QR hoặc Payment Intent</label>
        <input id="qr-text" type="text" maxlength="2953" spellcheck="false" autocomplete="off" value="${escape(state.pastedQr)}" placeholder="000201... · 2|99|... · QTF1|..." ${state.running ? "disabled" : ""}>
        <p>Dán VietQR, EMVCo, MoMo hoặc Payment Intent QR. Payment Intent được kiểm chứng với hóa đơn, merchant và chữ ký trước khi tạo bản xác nhận.</p>
      </div>` : picture ? `<div class="qr-preview">
        <img src="${escape(picture)}" width="65" height="65" alt="${state.mode === "intent" ? "Payment Intent QR" : "Mã QR mô phỏng"}">
        <div><strong>${escape(state.mode === "intent" ? state.activeIntent.title : state.sample.title)}</strong><p>${state.mode === "intent" ? `Case ${escape(state.activeIntent.case?.id ?? state.activeIntent.intent.caseId ?? "—")} · ${state.activeIntent.tampered ? "mô phỏng 1 ký tự chữ ký bị thay đổi" : "chữ ký và hạn dùng được kiểm chứng"}` : state.sample.kind === "registered" ? "Mã đã đăng ký của quầy" : "Mã mẫu để đối chiếu trước khi trả"}</p></div>
        <a class="btn compact" href="${escape(picture)}" download="${state.mode === "intent" ? "payment-intent.gif" : "qr-dung-quay-demo.gif"}" aria-label="Tải ảnh QR">${icon("download")} Tải ảnh</a>
      </div>` : paidInvoice() ? '<p class="muted">Hóa đơn của kịch bản này đã được thanh toán. Bấm Phiên demo mới để chạy lại.</p>'
        : '<p class="muted">Chọn quầy hoặc tra mã đơn để mở QR mẫu.</p>'}
    </section>`;
  }

  function qrReady() {
    const selected = state.mode === "intent" ? state.activeIntent
      : state.mode === "sample" ? state.sample : state.mode === "photo" ? state.uploaded : state.pastedQr.trim();
    return !state.running && state.orderInput.trim().toUpperCase() === state.order && Boolean(selected);
  }

  function sourceControls() {
    const suggestion = state.suggestion;
    const ready = suggestion?.status === "identified";
    const selectLocation = state.locationAllowed ? state.location ?? "" : "";
    const example = exampleInvoice();
    const sameArea = state.scenarioId === featuredScenario && example && selectLocation === scenario()?.location && suggestion?.candidates?.length === 2 && !state.order;
    const priceFor = (shop) => sameArea && state.data.invoices.some((invoice) => invoice.shop === shop.id && invoice.amount === example.amount)
      ? example.amount : null;
    const canCheck = qrReady();
    return `<div class="step-body">
      <h2>Gợi ý thanh toán</h2>
      <div class="controls">
        <div class="control"><label for="location">${icon("pin")} Vị trí mô phỏng</label>
          <select id="location" ${state.running ? "disabled" : ""}>
            <option value="" ${!selectLocation ? "selected" : ""}>Tắt vị trí, chọn quầy</option>
            ${state.data.locations.map((item) => `<option value="${item.id}" ${item.id === selectLocation ? "selected" : ""}>${escape(item.name)} · ±${item.accuracy} m</option>`).join("")}
          </select>
        </div>
        <form id="order-form" class="control">
          <label for="order-code">Mã trên phiếu</label>
          <div class="input-action">
            <input id="order-code" name="code" maxlength="24" value="${escape(state.orderInput)}" spellcheck="false" autocomplete="off" placeholder="Nhập mã đơn">
            <button type="submit" class="btn" ${state.running ? "disabled" : ""}>Tra mã</button>
          </div>
          <p class="field-hint" id="order-sync-hint"${state.orderInput.trim().toUpperCase() === state.order ? " hidden" : ""}>Bấm <strong>Tra mã</strong> để cập nhật phiếu trước khi kiểm tra QR.</p>
        </form>
      </div>
      ${ready ? shopCard(suggestion.merchant, { tag: ({ ranked: "Agent đề xuất", manual: "Khách chọn", invoice: "Theo hóa đơn" })[suggestion.source] })
        : suggestion ? `<section class="context-alert${sameArea ? " overlap-case" : ""}">
          <div class="context-title">${icon("pin")}<h3>${sameArea ? "Hai quầy trong cùng vùng sai số" : "Cần xác định quầy"}</h3></div>
          <p>${sameArea ? "Tra mã trên phiếu hoặc chọn quầy bạn đang mua." : escape(suggestion.prompt)}</p>
          <div class="candidate-grid">${suggestion.candidates.map((shop) => shopCard(shop, { pick: true, amount: priceFor(shop) })).join("")}</div>
        </section>` : '<p class="muted">Đang tra cứu quầy…</p>'}
      ${example && !state.order && (sameArea || state.scenarioId === "no-location") ? cashierSlip(example) : ""}
      ${paidInvoice() ? cashierSlip(paidInvoice()) : ""}
      ${ready && suggestion.invoice ? `<div class="invoice-amount"><div><span>Số tiền cần trả</span><br><strong>${money(suggestion.invoice.amount)}</strong></div><span>Hóa đơn ${escape(suggestion.invoice.code)}</span></div>`
        : ready ? `<div class="choices">
          ${suggestion.suggestedAmount ? `<div class="suggested-amount">
            <div class="suggested-amount-head">
              <span class="tag">${suggestion.suggestedAmount.source === "gemini" ? `${icon("spark")} Gemini đề xuất` : "Agent đề xuất"}</span>
              <strong>${money(suggestion.suggestedAmount.amount)}</strong>
            </div>
            <p>${escape(suggestion.suggestedAmount.reason)} Đã điền sẵn, bạn vẫn có thể chỉnh sửa.</p>
          </div>` : ""}
          ${suggestion.amounts.length ? '<p class="field-label">Mức từng trả tại quầy</p>' : ""}
          <div class="picks">${suggestion.amounts.map((item) => `<button type="button" class="amount-pick" data-action="set-amount" data-value="${item.amount}" aria-pressed="${state.amount === String(item.amount)}"><span class="amount-pick-top">${money(item.amount)}${suggestion.suggestedAmount?.amount === item.amount ? '<em class="pick-badge">Đề xuất</em>' : ""}</span><span>Đã trả ${item.count} lần</span></button>`).join("")}</div>
          <label class="control" for="payment-amount">Số tiền của lần mua này
            <input id="payment-amount" type="number" min="1" max="10000000" step="1" inputmode="numeric" placeholder="Nhập hoặc chọn số tiền (₫)" value="${escape(state.amount)}">
          </label>
        </div>` : ""}
      ${qrBlock()}
      <button class="btn primary block" type="button" data-action="check" ${canCheck ? "" : "disabled"}>${icon("qr")} ${state.running ? "Đang chạy agent…" : "Kiểm tra QR"}</button>
    </div>`;
  }

  function statusBox(tone, title, message) {
    return `<div class="status-box ${tone}" role="status">
      ${icon(tone === "good" ? "shield" : "alert")} <div><h3>${escape(title)}</h3><p>${escape(message)}</p></div>
    </div>`;
  }

  function comparison(fields) {
    if (!fields?.length) return "";
    return `<div class="compare" role="table" aria-label="Đối chiếu QR">
      <div class="compare-row compare-head" role="row"><span role="columnheader">Thông tin</span><span role="columnheader">Hồ sơ quầy / hóa đơn</span><span role="columnheader">Đọc từ QR</span></div>
      ${fields.map((row) => `<div class="compare-row" role="row">
        <strong role="rowheader">${escape(row.label)}</strong>
        <span role="cell">${escape(row.expected)}</span><span role="cell"${row.status === "mismatch" ? ' class="wrong"' : ""}>${escape(row.observed)}</span>
      </div>`).join("")}
    </div>`;
  }

  function paymentQrDetails(qr) {
    if (!qr) return "";
    const services = { QRIBFTTA: "Chuyển vào tài khoản", QRIBFTTC: "Chuyển vào thẻ", QRPUSH: "Thanh toán tại quầy" };
    const rows = [
      ["Định dạng", qr.format], ["Loại mã", qr.initiation], ["Dịch vụ", services[qr.service]],
      ["Ngân hàng", qr.bankName], ["BIN ngân hàng", qr.bankBin], ["Định danh người nhận", qr.recipient], ["Tên ghi trong mã", qr.merchantName],
      ["Số tiền ghi trong mã", qr.currency === "704" && qr.amount !== undefined ? money(Number(qr.amount)) : qr.amount],
      ["Tiền tệ (ISO 4217)", qr.currency === "704" ? "VND (704)" : qr.currency], ["Quốc gia", qr.country],
      ["Thành phố", qr.city], ["Mã hóa đơn", qr.bill], ["Mã tham chiếu", qr.reference],
      ["Nội dung", qr.purpose], ["Tên miền", qr.host], ["Kiểm tra CRC", qr.crc],
    ];
    return '<section class="review"><h3>Dữ liệu đọc từ QR</h3><dl>' +
      rows.filter(([, value]) => value !== undefined).map(([label, value]) =>
        '<dt>' + escape(label) + '</dt><dd>' + escape(value) + '</dd>').join("") + '</dl></section>';
  }

  function preview(draft) {
    return `<div class="review">
      <h3>Bản xem trước</h3>
      <div class="total">${money(draft.amount)}</div>
      <dl>
        <dt>Quầy</dt><dd>${escape(draft.merchant)}</dd>
        <dt>Người nhận</dt><dd>${escape(draft.recipient)}</dd>
        <dt>Nguồn số tiền</dt><dd>${escape(draft.amountSource)}</dd>
      </dl>
    </div>`;
  }

  function checkoutFixPanel() {
    const result = state.result;
    if (!result || !["mismatch", "needs_review"].includes(result.status)) return "";
    const advice = state.fixAdvice;
    const sourceLabel = advice
      ? (advice.source === "gemini" ? `${icon("spark")} Gemini đề xuất` : "Đề xuất cục bộ")
      : "Chưa phân tích";
    return `<section class="remediation-card" aria-labelledby="checkout-fix-title">
      <div class="remediation-head">
        <div class="remediation-title">${icon("spark")} <h3 id="checkout-fix-title">Trợ lý gợi ý xử lý</h3></div>
        <div class="remediation-tags">
          <span class="tag ${advice?.source === "gemini" ? "good" : "neutral"}">${sourceLabel}</span>
          <span class="tag neutral">advisory-only</span>
          <button class="btn compact" type="button" data-action="advise-checkout-fix" ${state.running ? "disabled" : ""}>${advice ? "Phân tích lại" : "Đề xuất cách xử lý"}</button>
        </div>
      </div>
      ${advice ? `
        ${advice.geminiFallback ? '<p class="remediation-note">Chưa gọi được Gemini; đang dùng gợi ý cục bộ để bạn tham khảo.</p>' : ""}
        <div class="remediation-blocks">
          <div class="remediation-item"><span>Chẩn đoán</span><p>${escape(advice.diagnosis)}</p></div>
          <div class="remediation-item"><span>Đề xuất cách xử lý</span><p>${escape(advice.proposedFix)}</p></div>
        </div>
        <div class="remediation-question" role="status">
          <strong>Agent hỏi lại bạn</strong>
          <p>${escape(advice.followUpQuestion)}</p>
        </div>
        ${state.fixPausedMessage ? `<div class="remediation-confirmed"><div><span class="tag good">Đã ghi nhận</span><strong>${escape(state.fixPausedMessage)}</strong></div></div>` : ""}
        <div class="remediation-options">
          ${advice.options.map((opt) => {
            const recommended = advice.recommendedAction === opt.id;
            return `<button type="button" class="remediation-opt${recommended ? " is-recommended" : ""}" data-action="apply-checkout-fix" data-fix-action="${escape(opt.id)}" data-order="${escape(opt.order || "")}" ${state.running ? "disabled" : ""}>
              <span class="remediation-opt-top"><strong>${escape(opt.label)}</strong>${recommended ? '<em class="pick-badge">Đề xuất</em>' : ""}</span>
              <small>${escape(opt.description)}</small>
            </button>`;
          }).join("")}
        </div>
      ` : '<p class="muted">Bấm <strong>Đề xuất cách xử lý</strong> để trợ lý tóm tắt nguyên nhân và gợi ý bước khắc phục an toàn.</p>'}
      <p class="remediation-foot">Trợ lý chỉ tư vấn và chờ bạn chọn bước tiếp theo; không thể bỏ qua sai lệch hay tự xác nhận thanh toán.</p>
    </section>`;
  }

  function resultPanel() {
    const result = state.result;
    const passed = result.status === "match";
    const bad = result.status === "mismatch";
    const label = passed ? "Khớp" : bad ? "Không khớp" : "Cần xác minh";
    const statusMessage = result.policy?.decision === "HOLD" ? policyReasons(result.policy) : (result.message || result.prompt);
    return `<div class="step-body" id="result">
      <h2 tabindex="-1" id="result-heading">Kết quả kiểm tra QR</h2>
      ${statusBox(passed ? "good" : bad ? "bad" : "warn", label, statusMessage)}
      ${policyDecision(result)}
      ${paymentQrDetails(result.paymentQr)}
      ${comparison(result.fields)}
      ${checkoutFixPanel()}
      ${state.scenarioId === "missing-slip" && !state.order && result.status === "needs_review" && exampleInvoice() ? cashierSlip(exampleInvoice()) : ""}
      ${passed ? preview(result.preview) : ""}
      <div class="actions">
        ${passed ? `<button class="btn primary" type="button" data-action="confirm" ${state.running ? "disabled" : ""}>${icon("check")} Xác nhận giao dịch mô phỏng</button>` : ""}
        ${result.case ? `<button class="btn" type="button" data-action="nav" data-value="trustops" data-case="${escape(result.case.id)}">Mở case TrustOps</button>` : ""}
        <button class="btn" type="button" data-action="edit">${passed ? "Chỉnh thông tin" : "Kiểm tra lại"}</button>
      </div>
    </div>`;
  }

  function receiptPanel() {
    const receipt = state.receipt;
    const caseRecord = receipt.caseId ? state.data.cases.find((item) => item.id === receipt.caseId) : null;
    return `<div class="step-body" id="receipt">
      <h2 tabindex="-1" id="receipt-heading">Kết quả xác nhận</h2>
      ${statusBox("good", state.replayed ? "Giao dịch đã được ghi trước đó" : "Đã ghi giao dịch mô phỏng",
        state.replayed ? `Cùng mã ${receipt.id}. Sổ giao dịch vẫn có ${state.receiptCount} mục.` : `Giao dịch ${receipt.id} đã được lưu vào sổ.`)}
      <div class="review">
        <div class="total">${money(receipt.amount)}</div>
        <dl><dt>Quầy</dt><dd>${escape(receipt.merchant)}</dd><dt>Mã giao dịch</dt><dd>${escape(receipt.id)}</dd>
          ${receipt.order ? `<dt>Mã đơn</dt><dd>${escape(receipt.order)}</dd>` : ""}
          ${receipt.caseId ? `<dt>TrustFlow case</dt><dd>${escape(receipt.caseId)}</dd>` : ""}</dl>
      </div>
      ${caseRecord ? `<p class="receipt-meta">Settlement event mô phỏng đã ghi vào ${escape(caseRecord.id)}. Merchant không cần dựa vào ảnh chuyển khoản.</p>` : ""}
      <div class="actions">
        <button class="btn primary" type="button" data-action="nav" data-value="ledger">Xem sổ giao dịch</button>
        ${caseRecord ? '<button class="btn" type="button" data-action="nav" data-value="trustops">Xem case TrustOps</button>' : ""}
        ${receipt.intentId || state.scenarioId === "replay" ? '<button class="btn" type="button" data-action="replay">Gửi lại xác nhận</button>' : ""}
        <button class="btn link" type="button" data-action="restart">Thử kịch bản khác</button>
      </div>
    </div>`;
  }

  function checkout() {
    const example = exampleInvoice();
    const subtitle = state.scenarioId === featuredScenario && example
      ? `Hai quầy gần nhau, cùng giá <strong>${money(example.amount)}</strong>. Dùng mã trên phiếu để tìm đúng quầy và đối chiếu QR trước khi trả.`
      : escape(scenario()?.guide || "Đối chiếu QR với hóa đơn của thu ngân rồi duyệt giao dịch mô phỏng.");
    const activeStep = state.stage === 3 ? receiptPanel() : state.stage === 2 ? resultPanel() : sourceControls();
    return hero("Thanh toán đúng quầy", subtitle, true) + agentDecision() +
      `<div class="columns"><section class="card checkout-card" aria-label="Luồng thanh toán">${steps()}${activeStep}</section>
        <aside class="evidence-stack" aria-label="Căn cứ và hoạt động của agent">${paymentEvidence()}${agentRun()}${activity()}</aside>
      </div>`;
  }

  function caseTone(status) {
    return ({ allowed: "good", settled: "good", held: "warn", reviewed: "warn" })[status] ?? "neutral";
  }

  function caseLabel(status) {
    return ({
      issued: "Đã phát hành", allowed: "Đã cho phép xem trước", held: "Safety hold",
      reviewed: "Đã giữ hold", settled: "Đã settlement",
    })[status] ?? status;
  }

  function dateLabel(value) {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? "—" : timeFormat.format(date);
  }

  function paymentIntentCard(value) {
    const active = currentIntent(value);
    if (!active) return "";
    const { intent, case: caseRecord, payload, title } = active;
    const usable = intent.status === "active" && intent.expiresAt > Date.now();
    const picture = qrImage(payload);
    return `<section class="payment-intent-card" aria-labelledby="intent-title-${escape(intent.id)}">
      <div class="card-title"><div>${icon("workflow")} <h2 id="intent-title-${escape(intent.id)}">Payment Intent</h2></div>
        <span class="tag ${usable ? "good" : "neutral"}">${escape(usable ? "active" : intent.status)}</span></div>
      <div class="intent-layout">
        <img src="${escape(picture)}" width="82" height="82" alt="Payment Intent QR ${escape(intent.order)}">
        <div><strong>${escape(title)}</strong><p>Hóa đơn ${escape(intent.order)} · ${money(intent.amount)}</p>
          <p>${usable ? `Có hạn đến ${escape(dateLabel(intent.expiresAt))}` : "Không còn dùng để mở luồng thanh toán."}</p></div>
      </div>
      <dl class="intent-details"><dt>TrustFlow case</dt><dd>${escape(caseRecord?.id ?? intent.caseId ?? "—")}</dd>
        <dt>Registry</dt><dd>Signed demo intent</dd></dl>
      <div class="actions">
        ${usable ? `<button class="btn primary compact" type="button" data-action="open-intent" data-value="${escape(intent.id)}">Mở luồng khách</button>` : ""}
        <a class="btn compact" href="${escape(picture)}" download="payment-intent-${escape(intent.order)}.gif">${icon("download")} Tải QR</a>
        <button class="btn compact" type="button" data-action="nav" data-value="trustops" data-case="${escape(caseRecord?.id ?? intent.caseId ?? "")}">Mở case</button>
      </div>
      <p class="intent-disclosure">QR và settlement event là dữ liệu mô phỏng trong demo registry, không phải tích hợp thanh toán MoMo thật.</p>
    </section>`;
  }

  function cashier() {
    const generated = state.lastInvoice;
    const qr = generated ? qrImage(generated.payload) : "";
    const latestIntent = currentIntent(state.lastIntent ?? state.data.paymentIntents.slice().reverse().find((item) => item.status === "active"));
    const sellerOptions = state.data.merchants.map((shop) => `<option value="${escape(shop.id)}">${escape(shop.name)}</option>`).join("");
    return hero("Quầy thu ngân", "Tạo hóa đơn mô phỏng để agent tra cứu số tiền và người nhận.") + `
      <div class="columns">
        <section class="card" aria-labelledby="cashier-title">
          <div class="card-title"><h2 id="cashier-title">Hóa đơn trong phiên</h2></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Mã đơn</th><th>Quầy</th><th>Số tiền</th><th>Trạng thái</th><th><span class="visually-hidden">Tác vụ</span></th></tr></thead>
              <tbody>${state.data.invoices.slice().reverse().map((item) => {
                const liveIntents = state.data.paymentIntents.filter((intent) => intent.order === item.code && ["active", "held"].includes(intent.status) && intent.expiresAt > Date.now());
                const activeIntent = liveIntents.slice().reverse().find((intent) => intent.status === "active");
                const heldIntent = !activeIntent ? liveIntents[liveIntents.length - 1] : null;
                return `<tr>
                <td><strong>${escape(item.code)}</strong></td><td>${escape(item.merchant)}</td><td>${money(item.amount)}</td>
                <td><span class="tag ${item.status === "paid" ? "good" : "neutral"}">${item.status === "paid" ? "Đã ghi" : "Chờ duyệt"}</span></td>
                <td>${item.status === "open" ? `<div class="table-actions"><button class="btn compact" type="button" data-action="use-invoice" data-value="${escape(item.code)}">Dùng</button>
                  ${activeIntent
                    ? `<span class="tag neutral">Intent đang hiệu lực</span><button class="btn compact" type="button" data-action="nav" data-value="trustops" data-case="${escape(activeIntent.caseId || "")}">Mở case</button>`
                    : heldIntent
                      ? `<span class="tag warn">Đang Safety Hold</span><button class="btn compact" type="button" data-action="nav" data-value="trustops" data-case="${escape(heldIntent.caseId || "")}">Mở TrustOps</button>`
                      : `<button class="btn primary compact" type="button" data-action="issue-intent" data-value="${escape(item.code)}">Phát hành Intent</button>`}</div>` : ""}</td>
              </tr>`;
              }).join("")}</tbody>
            </table>
          </div>
        </section>
        <section class="card" aria-labelledby="create-invoice-title">
          <div class="card-title"><h2 id="create-invoice-title">Lập hóa đơn</h2>${icon("counter")}</div>
          <form id="invoice-form" class="invoice-form">
            <label class="control" for="cashier-merchant">Quầy
              <select id="cashier-merchant" name="merchant" required>${sellerOptions}</select>
            </label>
            <label class="control" for="cashier-amount">Số tiền (₫)
              <input id="cashier-amount" name="amount" type="number" min="1" max="10000000" step="1" inputmode="numeric" value="49000" required>
            </label>
            <button class="btn primary" type="submit" ${state.running ? "disabled" : ""}>Lập hóa đơn</button>
          </form>
          ${generated ? `<div class="card qr-preview">
            <img src="${escape(qr)}" width="65" height="65" alt="QR hóa đơn ${escape(generated.invoice.code)}">
            <div><strong>${escape(generated.invoice.code)}</strong><p>${money(generated.invoice.amount)}</p></div>
            <a class="btn compact" href="${escape(qr)}" download="${escape(generated.invoice.code)}.gif">${icon("download")} Tải QR</a>
          </div>` : ""}
          ${latestIntent ? paymentIntentCard(latestIntent) : '<p class="muted">Phát hành Payment Intent cho một hóa đơn chờ duyệt để bắt đầu luồng TrustFlow.</p>'}
        </section>
      </div>`;
  }

  function caseEvents(record) {
    if (!record.events?.length) return '<p class="empty">Chưa có sự kiện cho case này.</p>';
    return `<ol class="case-events">${record.events.map((event) => `<li>
      <div><strong>${escape(event.type)}</strong><span>${escape(event.actor)}</span></div>
      <p>${escape(event.message)}</p><time datetime="${escape(new Date(event.at).toISOString())}">${escape(dateLabel(event.at))}</time>
    </li>`).join("")}</ol>`;
  }

  function isHoldCase(record) {
    return Boolean(record && (["held", "reviewed"].includes(record.status) || record.policy?.decision === "HOLD"));
  }

  function selectedTrustOpsCase() {
    const cases = state.data?.cases ?? [];
    return cases.find((record) => record.id === state.selectedCaseId) ?? cases[0] ?? null;
  }

  async function adviseCase(caseId, force = false) {
    const record = (state.data?.cases ?? []).find((item) => item.id === caseId);
    if (!isHoldCase(record)) return;
    const expectedSource = state.engine === "gemini" ? "gemini" : "local_advisor";
    if (!force && record.remediation && record.remediation.source === expectedSource) return;
    await api("ops/cases/advise", { caseId, engine: state.engine });
    state.data = await api("bootstrap");
    state.selectedCaseId = caseId;
  }

  async function confirmRemediation(caseId, action) {
    const response = await api("ops/cases/remediate", { caseId, action, note: state.remediationNote });
    if (response.newIntent) state.lastIntent = response.newIntent;
    state.remediationNote = "";
    state.data = await api("bootstrap");
    state.selectedCaseId = response.case.id;
  }

  function remediationPanel(record) {
    if (!isHoldCase(record)) return "";
    const rem = record.remediation;
    const resolution = rem?.resolution ?? null;
    const sourceLabel = rem
      ? (rem.source === "gemini" ? `${icon("spark")} Gemini đề xuất` : "Đề xuất cục bộ")
      : "Chưa phân tích";
    const replacementIntent = resolution?.newIntentId
      ? state.data.paymentIntents.find((item) => item.id === resolution.newIntentId)
      : null;
    const remainingOptions = rem?.options ?? [];
    const selectableOptions = resolution
      ? remainingOptions.filter((opt) => opt.id === "reissue_intent" && opt.id !== resolution.action)
      : remainingOptions;
    const showChoices = Boolean(rem && selectableOptions.length);
    return `<section class="remediation-card" aria-labelledby="remediation-title-${escape(record.id)}">
      <div class="remediation-head">
        <div class="remediation-title">${icon("spark")} <h3 id="remediation-title-${escape(record.id)}">Trợ lý gợi ý xử lý lỗi</h3></div>
        <div class="remediation-tags">
          <span class="tag ${rem?.source === "gemini" ? "good" : "neutral"}">${sourceLabel}</span>
          <span class="tag neutral">advisory-only</span>
          <button class="btn compact" type="button" data-action="advise-case" data-value="${escape(record.id)}" ${state.running ? "disabled" : ""}>${rem ? "Phân tích lại" : "Đề xuất xử lý"}</button>
        </div>
      </div>
      ${rem ? `
        ${rem.geminiFallback ? '<p class="remediation-note">Chưa gọi được Gemini; đang dùng gợi ý cục bộ để bạn tham khảo.</p>' : ""}
        <div class="remediation-blocks">
          <div class="remediation-item"><span>Chẩn đoán</span><p>${escape(rem.diagnosis)}</p></div>
          <div class="remediation-item"><span>Đề xuất cách xử lý</span><p>${escape(rem.proposedFix)}</p></div>
        </div>
        <div class="remediation-question" role="status">
          <strong>Agent hỏi lại bạn</strong>
          <p>${escape(rem.followUpQuestion)}</p>
        </div>
        ${resolution ? `<div class="remediation-confirmed">
          <div><span class="tag good">Bạn đã xác nhận</span><strong>${escape(resolution.label)}</strong></div>
          ${resolution.note ? `<p class="remediation-reply">Phản hồi của bạn: “${escape(resolution.note)}”</p>` : ""}
          <div class="actions">
            ${resolution.newCaseId ? `<button class="btn compact" type="button" data-action="select-case" data-value="${escape(resolution.newCaseId)}">Mở hồ sơ mới ${escape(resolution.newCaseId)}</button>` : ""}
            ${resolution.action === "recheck_slip" ? `<button class="btn compact primary" type="button" data-action="use-invoice" data-value="${escape(record.attemptedOrder || record.order)}">Mở màn Thanh toán (${escape(record.attemptedOrder || record.order)})</button>` : ""}
          </div>
          ${replacementIntent ? paymentIntentCard(replacementIntent) : ""}
        </div>` : ""}
        ${showChoices ? `<div class="remediation-respond">
          <label class="control" for="remediation-note">${resolution ? "Ghi chú bổ sung (không bắt buộc)" : "Câu trả lời / ghi chú xác nhận của bạn (không bắt buộc)"}
            <input id="remediation-note" type="text" maxlength="200" value="${escape(state.remediationNote)}" placeholder="Ví dụ: Đã kiểm tra tại quầy, cấp mã mới giúp khách…">
          </label>
          <div class="remediation-options">
            ${selectableOptions.map((opt) => {
              const recommended = !resolution && rem.recommendedAction === opt.id;
              return `<button type="button" class="remediation-opt${recommended ? " is-recommended" : ""}" data-action="confirm-remediation" data-case="${escape(record.id)}" data-remediation="${escape(opt.id)}" ${state.running ? "disabled" : ""}>
                <span class="remediation-opt-top"><strong>${escape(opt.label)}</strong>${recommended ? '<em class="pick-badge">Đề xuất</em>' : ""}</span>
                <small>${escape(opt.description)}</small>
              </button>`;
            }).join("")}
          </div>
        </div>` : ""}
      ` : '<p class="muted">Bấm <strong>Đề xuất xử lý</strong> để trợ lý tóm tắt nguyên nhân lỗi, gợi ý phương án khắc phục an toàn và hỏi xác nhận của bạn.</p>'}
      <p class="remediation-foot">Trợ lý chỉ tư vấn và chờ bạn xác nhận; không thể tự mở khóa Safety Hold hoặc chuyển tiền.</p>
    </section>`;
  }

  function trustops() {
    const cases = state.data.cases;
    const selected = selectedTrustOpsCase();
    const activeCount = state.data.paymentIntents.filter((intent) => intent.status === "active" && intent.expiresAt > Date.now()).length;
    const heldCount = cases.filter((record) => record.status === "held").length;
    const settledCount = cases.filter((record) => record.status === "settled").length;
    return hero("TrustOps case console", "Quan sát quyết định deterministic, quyền hạn từng agent, trợ lý AI đề xuất cách xử lý lỗi và dấu vết settlement chung giữa khách, merchant và TrustOps.") + `
      <section class="trustops-stats" aria-label="Tổng quan TrustOps">
        <div class="stat"><span>Intent đang hiệu lực</span><strong>${activeCount}</strong></div>
        <div class="stat warn-stat"><span>Case đang hold</span><strong>${heldCount}</strong></div>
        <div class="stat good-stat"><span>Đã settlement</span><strong>${settledCount}</strong></div>
      </section>
      <div class="trustops-grid">
        <section class="card" aria-labelledby="case-list-title">
          <div class="card-title"><h2 id="case-list-title">TrustFlow cases</h2>${icon("workflow")}</div>
          <p class="subtext">Case là audit trail chung; trạng thái policy không phải kết luận gian lận.</p>
          ${cases.length ? `<ol class="case-list">${cases.map((record) => `<li>
            <button type="button" class="case-row${record.id === selected?.id ? " selected" : ""}" data-action="select-case" data-value="${escape(record.id)}" aria-pressed="${record.id === selected?.id}">
              <span><strong>${escape(record.id)}</strong><small>${escape(record.order)}</small></span>
              <span class="tag ${caseTone(record.status)}">${escape(caseLabel(record.status))}</span>
            </button>
          </li>`).join("")}</ol>` : '<p class="empty">Chưa có case. Thu ngân có thể phát hành Payment Intent từ một hóa đơn chờ duyệt.</p>'}
        </section>
        <section class="card case-detail" aria-labelledby="trustops-title">
          <div class="card-title"><h2 id="trustops-title">${selected ? escape(selected.id) : "Chọn một case"}</h2>${selected ? `<span class="tag ${caseTone(selected.status)}">${escape(caseLabel(selected.status))}</span>` : ""}</div>
          ${selected ? `<div class="case-summary">
            <dl><dt>Hóa đơn</dt><dd>${escape(selected.order)}</dd><dt>Merchant profile</dt><dd>${escape(state.data.merchants.find((item) => item.id === selected.merchantId)?.name ?? selected.merchantId)}</dd>
              <dt>Intent</dt><dd>${escape(selected.intentId.slice(0, 8))}</dd><dt>Policy</dt><dd>${escape(selected.policy?.decision ?? "Chưa kiểm tra")}</dd></dl>
          </div>
          ${policyDecision(selected)}
          ${remediationPanel(selected)}
          ${agentRun(selected.agentRun, selected, true)}
          <section class="case-events-panel"><h3>Audit events</h3>${caseEvents(selected)}</section>
          <div class="trustops-actions">
            ${selected.status === "held" ? `<button class="btn danger" type="button" data-action="review-case" data-value="${escape(selected.id)}">Giữ Safety Hold</button>` : ""}
            <p>Quyền TrustOps: chỉ có thể ghi nhận giữ HOLD hoặc chọn phương án an toàn do bạn xác nhận. Không có nút release tiền hay override Policy Guardian.</p>
          </div>` : '<p class="empty">Chọn hoặc tạo case để xem workflow.</p>'}
        </section>
      </div>`;
  }

  function ledger() {
    const receipts = state.data.receipts;
    const total = receipts.reduce((sum, data) => sum + data.amount, 0);
    return hero("Sổ giao dịch", "Các xác nhận mô phỏng được ghi trong phiên demo này.") + `
      <section class="card" aria-labelledby="ledger-title">
        <div class="card-title"><h2 id="ledger-title">Giao dịch đã ghi</h2>${icon("receipt")}</div>
        <div class="ledger-stats">
          <div class="stat"><span>Số giao dịch</span><strong>${receipts.length}</strong></div>
          <div class="stat"><span>Tổng số tiền mô phỏng</span><strong>${money(total)}</strong></div>
        </div>
        ${receipts.length ? `<div class="table-wrap">
          <table><thead><tr><th>Mã giao dịch</th><th>Quầy</th><th>Mã đơn</th><th>Case</th><th>Số tiền</th><th>Thời gian</th></tr></thead>
          <tbody>${receipts.map((item) => `<tr><td><strong>${escape(item.id)}</strong></td><td>${escape(item.merchant)}</td><td>${escape(item.order || "QR tĩnh")}</td><td>${escape(item.caseId || "—")}</td><td>${money(item.amount)}</td><td>${escape(timeFormat.format(new Date(item.createdAt)))}</td></tr>`).join("")}</tbody></table>
        </div>` : '<p class="empty">Chưa có giao dịch mô phỏng trong phiên.</p>'}
      </section>`;
  }

  function privacy() {
    return `<dialog id="privacy" aria-labelledby="privacy-title">
      <form id="privacy-form">
        <h2 id="privacy-title">Quyền riêng tư</h2>
        <label class="switch"><input name="location" type="checkbox" ${state.locationAllowed ? "checked" : ""}> Dùng vị trí mô phỏng trong phiên</label>
        <label class="switch"><input name="history" type="checkbox" ${state.historyAllowed && !state.data.historyCleared ? "checked" : ""} ${state.data.historyCleared ? "disabled" : ""}> Dùng lịch sử mẫu để gợi ý</label>
        <p class="muted">Khi bật vị trí và máy chủ có Gemini, agent gửi khoảng cách mô phỏng đến từng quầy cùng độ sai số. Ảnh QR được đọc trên thiết bị.</p>
        <div class="actions"><button class="btn primary" type="submit">Áp dụng</button>
          <button type="button" class="btn danger" data-action="clear-history" ${state.data.historyCleared ? "disabled" : ""}>${state.data.historyCleared ? "Đã xóa lịch sử mẫu" : "Xóa lịch sử mẫu"}</button>
          <button type="button" class="btn" data-action="close-privacy">Đóng</button>
        </div>
      </form>
    </dialog>`;
  }

  function engineSwitch() {
    const geminiReady = Boolean(state.data?.geminiConfigured);
    return `<div class="engine-switch" role="group" aria-label="Bộ xếp hạng quầy">
      <button type="button" class="engine-opt${state.engine === "local" ? " is-active" : ""}" data-action="set-engine" data-value="local" aria-pressed="${state.engine === "local"}" ${state.running ? "disabled" : ""}>Local Ranker</button>
      <button type="button" class="engine-opt${state.engine === "gemini" ? " is-active" : ""}" data-action="set-engine" data-value="gemini" aria-pressed="${state.engine === "gemini"}" ${state.running || !geminiReady ? "disabled" : ""} title="${geminiReady ? "Dùng Gemini API để gợi ý quầy theo vị trí" : "Chưa cấu hình GEMINI_API_KEY trên máy chủ"}">${icon("spark")} Gemini Agent</button>
    </div>`;
  }

  function render() {
    if (!state.data) return;
    const current = pages[state.page];
    const page = { checkout, cashier, trustops, ledger }[state.page];
    root.innerHTML = `<div class="shell">
      <aside class="sidebar">
        <div class="brand"><div class="mark" aria-hidden="true">DQ</div><div><strong>Đúng Quầy</strong><small>Agent thanh toán</small></div></div>
        <nav class="nav" aria-label="Điều hướng">${nav()}</nav>
        <p class="side-note">${icon("shield")} Giao dịch mô phỏng</p>
      </aside>
      <div class="workspace">
        <header class="topbar">
          <span class="current-page">${icon(current.icon)} ${current.name}</span>
          <div class="top-actions">
            ${engineSwitch()}
            <button class="btn compact" type="button" data-action="privacy">${icon("shield")} Quyền riêng tư</button>
            <button class="btn compact" type="button" data-action="new-session">${icon("reset")} Phiên demo mới</button>
          </div>
        </header>
        <main class="content" aria-busy="${state.running}">
          ${state.error ? `<p class="error" role="alert">${escape(state.error)}</p>` : ""}
          ${page()}
        </main>
      </div>
    </div>${privacy()}`;
  }

  async function busy(action, focus = "") {
    if (state.running) return;
    state.running = true;
    state.error = "";
    render();
    try {
      await action();
    } catch (error) {
      state.error = error.message;
    } finally {
      state.running = false;
      render();
      if (focus && !state.error) document.getElementById(focus)?.focus();
      if (state.error) document.querySelector(".error")?.scrollIntoView({ block: "nearest" });
    }
  }

  root.addEventListener("toggle", (event) => {
    if (event.target?.dataset?.tracePanel === "true") state.traceOpen = event.target.open;
  }, true);

  root.addEventListener("input", (event) => {
    if (event.target.id === "payment-amount") {
      state.amount = event.target.value;
      state.amountAuto = false;
      root.querySelectorAll(".amount-pick").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.value === state.amount)));
    }
    if (event.target.id === "order-code") {
      state.orderInput = event.target.value;
      const checkButton = root.querySelector('[data-action="check"]');
      if (checkButton) checkButton.disabled = !qrReady();
      const hint = root.querySelector("#order-sync-hint");
      if (hint) hint.hidden = state.orderInput.trim().toUpperCase() === state.order;
    }
    if (event.target.id === "qr-text") {
      state.pastedQr = event.target.value;
      const checkButton = root.querySelector('[data-action="check"]');
      if (checkButton) checkButton.disabled = !qrReady();
    }
    if (event.target.id === "remediation-note") {
      state.remediationNote = event.target.value;
    }
  });

  root.addEventListener("change", (event) => {
    const select = event.target;
    if (select.id === "scenario" && select.value) void busy(() => chooseScenario(select.value));
    if (select.id === "invoice-qr-sample" && invoiceQrSamples.some(([kind]) => kind === select.value)) {
      void busy(async () => {
        state.invoiceQrSample = select.value;
        await loadSample();
      });
    }
    if (select.id === "location") void busy(async () => {
      state.locationAllowed = Boolean(select.value);
      remember("location", state.locationAllowed);
      state.location = select.value || state.location;
      state.manual = "";
      state.order = "";
      state.orderInput = "";
      await suggest();
    });
    if (select.id === "qr-photo" && select.files[0]) {
      const file = select.files[0];
      void busy(() => readPhoto(file));
    }
  });

  root.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    const values = new FormData(form);
    if (form.id === "order-form") void busy(async () => {
      state.order = String(values.get("code")).trim().toUpperCase();
      state.orderInput = state.order;
      state.manual = "";
      await suggest();
    });
    if (form.id === "invoice-form") void busy(async () => {
      state.lastInvoice = await api("cashier/invoices", { merchant: values.get("merchant"), amount: Number(values.get("amount")) });
      state.data = await api("bootstrap");
    });
    if (form.id === "privacy-form") {
      document.querySelector("#privacy")?.close();
      state.locationAllowed = values.has("location");
      state.historyAllowed = values.has("history");
      remember("location", state.locationAllowed);
      remember("history", state.historyAllowed);
      if (state.page === "checkout" && state.stage === 1) void busy(suggest);
      else render();
    }
  });

  root.addEventListener("click", (event) => {
    const control = event.target.closest("[data-action]");
    if (!control || state.running) return;
    const { action, value } = control.dataset;
    switch (action) {
      case "nav":
        if (!pages[value]) break;
        state.page = value;
        if (control.dataset.case) state.selectedCaseId = control.dataset.case;
        if (value === "trustops") {
          void busy(async () => {
            state.data = await api("bootstrap");
            const selected = selectedTrustOpsCase();
            if (isHoldCase(selected) && !selected.remediation) await adviseCase(selected.id);
          });
        } else if (["ledger", "cashier"].includes(value)) {
          void busy(async () => { state.data = await api("bootstrap"); });
        } else render();
        break;
      case "privacy":
        document.querySelector("#privacy").showModal();
        break;
      case "close-privacy":
        document.querySelector("#privacy").close();
        break;
      case "clear-history":
        void busy(async () => {
          await api("privacy/history", {});
          state.data = await api("bootstrap");
          state.historyAllowed = false;
          remember("history", false);
          await suggest();
        });
        break;
      case "set-engine":
        if (!["local", "gemini"].includes(value) || value === state.engine) break;
        if (value === "gemini" && !state.data?.geminiConfigured) break;
        state.engine = value;
        remember("engine", value);
        if (state.page === "checkout") {
          if (state.stage === 1) void busy(suggest);
          else if (state.stage === 2 && ["mismatch", "needs_review"].includes(state.result?.status)) void busy(adviseCheckoutFix);
          else render();
        } else if (state.page === "trustops") {
          const selected = selectedTrustOpsCase();
          if (isHoldCase(selected)) void busy(() => adviseCase(selected.id, true));
          else render();
        } else render();
        break;
      case "new-session":
        void busy(async () => {
          state.data = await api("session/new", {});
          state.engine = resolveEngine(state.data);
          state.page = "checkout";
          state.lastInvoice = null;
          state.lastIntent = null;
          state.activeIntent = null;
          state.selectedCaseId = "";
          state.remediationNote = "";
          await chooseScenario(featuredScenario);
        });
        break;
      case "use-example-order": {
        const example = exampleInvoice();
        if (!example || example.status !== "open") break;
        void busy(async () => {
          state.order = example.code;
          state.orderInput = example.code;
          state.manual = "";
          await suggest();
        });
        break;
      }
      case "qr-mode":
        state.mode = value;
        render();
        break;
      case "pick-manual":
        void busy(async () => {
          state.manual = "";
          state.order = "";
          state.orderInput = "";
          state.location = null;
          await suggest();
        });
        break;
      case "choose-merchant":
        void busy(async () => {
          state.manual = value;
          state.order = "";
          state.orderInput = "";
          await suggest();
        });
        break;
      case "set-amount":
        state.amount = value;
        state.amountAuto = false;
        render();
        break;
      case "check":
        if (state.orderInput.trim().toUpperCase() !== state.order) {
          state.error = "Tra mã trên phiếu trước khi kiểm tra QR.";
          render();
          break;
        }
        void busy(check, "result-heading");
        break;
      case "edit":
        void busy(suggest);
        break;
      case "confirm":
        if (state.result?.preview) void busy(() => capture(state.result.preview.id), "receipt-heading");
        break;
      case "replay":
        if (state.lastDraft) void busy(() => capture(state.lastDraft), "receipt-heading");
        break;
      case "restart":
        void busy(() => chooseScenario(state.scenarioId === featuredScenario ? "familiar" : featuredScenario), "scenario");
        break;
      case "use-invoice":
        void busy(() => openInvoice(value));
        break;
      case "issue-intent":
        void busy(async () => {
          await issuePaymentIntent(value);
          state.selectedCaseId = state.lastIntent?.case?.id ?? "";
        });
        break;
      case "load-scenario-intent":
        void busy(loadScenarioIntent);
        break;
      case "open-intent":
        void busy(() => launchIntent(state.data.paymentIntents.find((item) => item.id === value)));
        break;
      case "select-case":
        state.selectedCaseId = value;
        state.remediationNote = "";
        if (isHoldCase(selectedTrustOpsCase()) && !selectedTrustOpsCase()?.remediation) {
          void busy(() => adviseCase(value));
        } else render();
        break;
      case "advise-checkout-fix":
        void busy(adviseCheckoutFix);
        break;
      case "apply-checkout-fix": {
        const fixAction = control.dataset.fixAction;
        const fixOrder = control.dataset.order || "";
        const focusTarget = fixAction === "enter_amount" ? "payment-amount" : fixAction === "edit_payment" ? "order-code" : "";
        if (fixAction) void busy(() => applyCheckoutFix(fixAction, fixOrder), focusTarget);
        break;
      }
      case "advise-case":
        void busy(() => adviseCase(value, true));
        break;
      case "confirm-remediation":
        if (control.dataset.case && control.dataset.remediation) {
          void busy(() => confirmRemediation(control.dataset.case, control.dataset.remediation));
        }
        break;
      case "review-case":
        void busy(async () => {
          const reviewed = await api("ops/cases/decision", { caseId: value, decision: "keep_hold" });
          state.data = await api("bootstrap");
          state.selectedCaseId = reviewed.case.id;
        });
        break;
    }
  });

  api("bootstrap").then(async (data) => {
    state.data = data;
    state.engine = resolveEngine(data);
    await busy(() => chooseScenario(featuredScenario));
  }).catch((error) => {
    root.innerHTML = `<main class="loading"><h1>Đúng Quầy</h1><p class="error" role="alert">${escape(error.message)}</p><a href="/" class="btn">Tải lại</a></main>`;
  });
