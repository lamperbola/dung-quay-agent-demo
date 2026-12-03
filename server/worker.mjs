const MAX_AMOUNT = 10_000_000;
const DRAFT_TTL = 300_000;
const TRUSTFLOW_TTL = 300_000;
const SESSION_TTL = 86_400;
const COOKIE = "dq_demo";
const SAFE_ID = /^[A-Z0-9-]{1,24}$/;
const SESSION_ID = /^[a-f0-9-]{36}$/;
const PAYEE_ID = /^DEMO-PAYEE-[0-9]{4}$/;
const TRUSTFLOW_ID = /^[a-f0-9-]{36}$/;
const TRUSTFLOW_SIGNATURE = /^[0-9a-f]{64}$/;
const TRUSTFLOW_CASE_ID = /^TF-[A-F0-9]{8}$/;
const TRUSTFLOW_PREFIX = "QTF1";
const TRUSTFLOW_POLICY_VERSION = "trustflow-v1";
const encoder = new TextEncoder();

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const shops = [
  { id: "com-goc-san", name: "Cơm Góc Sân", category: "Cơm phần", counter: "Sảnh A · Quầy 01", initials: "CS", tone: "iris", x: 0, y: 0, payee: "DEMO-PAYEE-2101" },
  { id: "bun-quay-02", name: "Bún Quầy 02", category: "Bún và mì", counter: "Sảnh A · Quầy 02", initials: "B2", tone: "mint", x: 10, y: 0, payee: "DEMO-PAYEE-2102" },
  { id: "ca-phe-hien", name: "Cà phê Hiên", category: "Đồ uống", counter: "Sảnh B · Quầy 03", initials: "CH", tone: "apricot", x: 50, y: 24, payee: "DEMO-PAYEE-2103" },
];
const locations = [
  { id: "near-com", name: "Trước quầy cơm", accuracy: 7, x: -4, y: 0, hour: 12 },
  { id: "between", name: "Giữa hai quầy sảnh A", accuracy: 18, x: 5, y: 0, hour: 12 },
  { id: "near-coffee", name: "Trong sảnh B", accuracy: 6, x: 51, y: 24, hour: 9 },
];
const history = {
  "com-goc-san": [
    { amount: 35000, count: 4, hour: 12 },
    { amount: 42000, count: 2, hour: 13 },
  ],
  "bun-quay-02": [
    { amount: 35000, count: 2, hour: 12 },
    { amount: 40000, count: 1, hour: 11 },
  ],
  "ca-phe-hien": [
    { amount: 29000, count: 4, hour: 9 },
    { amount: 39000, count: 1, hour: 10 },
  ],
};

export const scenarios = [
  { id: "familiar", group: "Tìm quầy và số tiền", name: "Quầy quen, QR tĩnh", location: "near-com", sample: "registered", guide: "Thử chọn một mức từng trả hoặc nhập số tiền của lần mua này." },
  { id: "overlap", group: "Tìm quầy và số tiền", name: "Hai quầy cùng giá 35.000 ₫", location: "between", expectedOrder: "B-3502", sample: "invoice", guide: "Hai quầy cùng nằm trong vùng sai số. Mã in trên phiếu của bạn là B-3502." },
  { id: "invoice-49", group: "Tìm quầy và số tiền", name: "Hóa đơn đổi thành 49.000 ₫", location: "near-com", order: "A-4901", sample: "invoice", guide: "Hóa đơn hôm nay có giá 49.000 ₫. Mức từng trả thường là 35.000 ₫." },
  { id: "wrong-payee", group: "Đối chiếu QR", name: "QR ghi người nhận khác", location: "near-com", order: "A-4901", sample: "wrong-payee", guide: "Hãy đối chiếu người nhận đọc từ QR với hồ sơ của quầy." },
  { id: "wrong-amount", group: "Đối chiếu QR", name: "QR sai số tiền hóa đơn", location: "near-com", order: "A-4901", sample: "wrong-amount", guide: "QR ghi 35.000 ₫. Thu ngân đã lập hóa đơn 49.000 ₫." },
  { id: "unsupported", group: "Đối chiếu QR", name: "QR chứa liên kết ngoài", location: "near-com", order: "A-4901", sample: "unsupported", guide: "Ảnh QR mẫu chứa địa chỉ minh họa. Agent sẽ yêu cầu kiểm tra lại mã." },
  { id: "replay", group: "Kiểm soát giao dịch", name: "Xác nhận hai lần", location: "near-coffee", order: "C-2901", sample: "invoice", guide: "Xác nhận giao dịch, sau đó bấm Gửi lại xác nhận để kiểm tra sổ giao dịch." },
  { id: "no-location", name: "Tắt vị trí, tra phiếu cà phê", group: "Tìm quầy và số tiền", location: null, expectedOrder: "C-2901", sample: "invoice", guide: "Bạn chưa chia sẻ vị trí. Dùng phiếu C-2901 để tìm quầy và số tiền của đơn." },
  { id: "missing-slip", name: "Quét hóa đơn khi chưa đưa phiếu", group: "Đối chiếu QR", location: null, merchant: "com-goc-san", sample: "invoice", sampleOrder: "A-4901", expectedOrder: "A-4901", guide: "Kiểm tra QR trước khi tra phiếu. Sau đó tra mã A-4901 để xem vì sao quyết định thay đổi." },
  { id: "wrong-slip", name: "Cùng quầy, quét nhầm đơn bên cạnh", group: "Đối chiếu QR", location: "near-com", order: "A-4901", sample: "invoice", sampleOrder: "A-3501", guide: "Bạn cầm phiếu A-4901 nhưng quét QR của đơn A-3501. So từng dòng ở bảng đối chiếu." },
  { id: "damaged-qr", name: "QR hóa đơn bị lỗi CRC", group: "Đối chiếu QR", location: "near-com", order: "A-4901", sample: "bad-crc", guide: "Thu ngân đã lập đúng hóa đơn. Kiểm tra xem agent dừng ở đâu khi nội dung QR bị lỗi." },
  { id: "bank-amount", name: "VietQR đúng giá, chưa rõ chủ tài khoản", group: "Đối chiếu QR", location: null, order: "A-4901", sampleText: "00020101021238540010A00000072701240006970403011000000000000208QRIBFTTA53037045405490005802VN6304D7EE", guide: "VietQR mẫu ghi 49.000 ₫. Kiểm tra xem số tiền khớp hóa đơn đã đủ để xác nhận người nhận chưa." },
  { id: "momo-mismatch", name: "QR MoMo cá nhân lệch số tiền", group: "Đối chiếu QR", location: null, order: "A-4901", sampleText: "2|99|0900001234|Người nhận mẫu||0|0|35000||transfer_myqr", guide: "QR MoMo mẫu ghi 35.000 ₫ trong khi hóa đơn A-4901 là 49.000 ₫. Agent tách dữ liệu QR và chặn trước xác nhận." },
  { id: "signed-order", name: "Thu ngân phát hành QR có chữ ký", group: "Kiểm soát giao dịch", location: null, order: "C-2901", intentOrder: "C-2901", guide: "Lấy QR do thu ngân phát hành, rồi kiểm tra chữ ký, hóa đơn và quyền tạo bản xem trước." },
  { id: "signed-other", name: "QR có chữ ký thuộc một hóa đơn khác", group: "Kiểm soát giao dịch", location: null, order: "A-3501", intentOrder: "A-4901", guide: "Phiếu cần trả là A-3501. Lấy QR đã ký cho A-4901 rồi kiểm tra lý do hồ sơ bị giữ ở TrustOps." },
  { id: "tampered-intent", name: "QR có chữ ký bị sửa chữ ký", group: "Kiểm soát giao dịch", location: null, order: "B-3502", intentOrder: "B-3502", tamperSignature: true, guide: "Lấy QR có chữ ký cho B-3502 (mô phỏng bị sửa 1 ký tự chữ ký) để xem Policy Guardian tạm giữ giao dịch." },
];

export function freshSession() {
  return {
    invoices: [
      { code: "A-3501", shop: "com-goc-san", amount: 35000, status: "open" },
      { code: "B-3502", shop: "bun-quay-02", amount: 35000, status: "open" },
      { code: "A-4901", shop: "com-goc-san", amount: 49000, status: "open" },
      { code: "C-2901", shop: "ca-phe-hien", amount: 29000, status: "open" },
    ],
    historyCleared: false,
    draft: null,
    ledger: [],
    paymentIntents: [],
    cases: [],
  };
}

const shopById = (id) => shops.find((shop) => shop.id === id);
const money = (amount) => new Intl.NumberFormat("vi-VN").format(amount) + " ₫";
const mask = (id) => "•••• " + id.slice(-4);

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexBytes(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function trustflowSecret(env) {
  return typeof env.TRUSTFLOW_HMAC_KEY === "string" && env.TRUSTFLOW_HMAC_KEY.trim()
    ? env.TRUSTFLOW_HMAC_KEY.trim()
    : "demo-only-trustflow-signing-key";
}

function intentMessage(intent) {
  return [
    TRUSTFLOW_PREFIX, intent.id, intent.merchantId, intent.recipient, intent.amount,
    intent.currency, intent.order, intent.issuedAt, intent.expiresAt, intent.nonce,
  ].join("|");
}

async function intentKey(env) {
  return crypto.subtle.importKey(
    "raw", encoder.encode(trustflowSecret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

async function signIntent(intent, env) {
  return hex(await crypto.subtle.sign("HMAC", await intentKey(env), encoder.encode(intentMessage(intent))));
}

async function validIntentSignature(intent, signature, env) {
  return TRUSTFLOW_SIGNATURE.test(signature)
    && crypto.subtle.verify("HMAC", await intentKey(env), hexBytes(signature), encoder.encode(intentMessage(intent)));
}

function publicIntent(intent) {
  return {
    id: intent.id,
    payload: [TRUSTFLOW_PREFIX, intent.id, intent.signature].join("|"),
    merchantId: intent.merchantId,
    recipient: mask(intent.recipient),
    amount: intent.amount,
    currency: intent.currency,
    order: intent.order,
    issuedAt: intent.issuedAt,
    expiresAt: intent.expiresAt,
    status: intent.status,
    caseId: intent.caseId,
  };
}

function publicCase(record) {
  return {
    id: record.id,
    intentId: record.intentId,
    merchantId: record.merchantId,
    order: record.order,
    attemptedOrder: record.attemptedOrder ?? null,
    status: record.status,
    policy: record.policy,
    agentRun: record.agentRun,
    events: record.events,
    remediation: record.remediation ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function agentRunEntry(agent, source, authority, status, summary, evidenceIds = []) {
  return { agent, source, authority, status, summary, evidenceIds };
}

function policyResult(decision, reasonCodes) {
  return { version: TRUSTFLOW_POLICY_VERSION, decision, reasonCodes };
}

function addCaseEvent(record, type, actor, message, now) {
  record.events.unshift({ id: crypto.randomUUID(), type, actor, message, at: now });
  if (record.events.length > 20) record.events.length = 20;
  record.updatedAt = now;
}

function publicShop(shop) {
  const { id, name, category, counter, initials, tone } = shop;
  return { id, name, category, counter, initials, tone };
}

function publicInvoice(invoice) {
  return { ...invoice, merchant: shopById(invoice.shop).name };
}

function addTrace(trace, tool, title, message) {
  trace.push({ tool, title, message });
}

function amountValue(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_AMOUNT) {
    throw new RequestError("Nhập số tiền nguyên từ 1 đến " + money(MAX_AMOUNT) + ".");
  }
  return value;
}

function normalizeOrder(value) {
  if (value == null || value === "") return "";
  if (typeof value !== "string") throw new RequestError("Mã đơn cần ở dạng văn bản.");
  const code = value.trim().toUpperCase();
  if (code && !SAFE_ID.test(code)) throw new RequestError("Mã đơn chỉ gồm chữ, số và dấu gạch ngang.");
  return code;
}

function amountsFor(shop, state, useHistory) {
  if (state.historyCleared || useHistory !== true) return [];
  return history[shop.id].slice().sort((a, b) => b.count - a.count).slice(0, 2)
    .map(({ amount, count }) => ({ amount, count }));
}

const labeledExamples = [
  [[.99, .90, .95], 1], [[.89, .68, .92], 1], [[.99, 0, 0], 1],
  [[.67, .98, .94], 1], [[.76, .45, .80], 1], [[.89, .31, .42], 1],
  [[.71, .78, .52], 1], [[.81, .65, .33], 1], [[.78, 0, 0], 1],
  [[.02, .81, .92], 0], [[.21, .50, .34], 0], [[.32, 0, 0], 0],
  [[.50, .08, .05], 0], [[.06, 0, 0], 0], [[.24, .71, .80], 0],
  [[.44, .20, .52], 0], [[.41, .52, .20], 0], [[.31, .47, .89], 0],
];

const sigmoid = (value) => 1 / (1 + Math.exp(-value));

function trainRanker() {
  const fit = [0, 0, 0, 0];
  for (let epoch = 0; epoch < 500; epoch += 1) {
    for (const [features, label] of labeledExamples) {
      const input = [1, ...features];
      const error = label - sigmoid(input.reduce((sum, feature, index) => sum + feature * fit[index], 0));
      input.forEach((feature, index) => {
        fit[index] += 0.15 * (error * feature - (index === 0 ? 0 : .001 * fit[index]));
      });
    }
  }
  return fit;
}

const weights = trainRanker();

function nearby(location, withHistory) {
  const maxDistance = Math.max(35, location.accuracy * 2);
  return shops.map((shop) => {
    const distance = Math.hypot(location.x - shop.x, location.y - shop.y);
    const visits = withHistory ? history[shop.id] : [];
    const frequency = Math.min(visits.reduce((sum, visit) => sum + visit.count, 0) / 6, 1);
    const timeAffinity = visits.length ? Math.max(...visits.map((visit) => Math.max(0, 1 - Math.abs(visit.hour - location.hour) / 4))) : 0;
    const proximity = Math.max(0, 1 - distance / maxDistance);
    const score = sigmoid(weights[0] + weights[1] * proximity + weights[2] * frequency + weights[3] * timeAffinity);
    return { shop, distance, score };
  }).filter(({ distance }) => distance <= maxDistance).sort((a, b) => b.score - a.score || a.distance - b.distance);
}

function geminiModels(env) {
  const primary = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  if (!/^[A-Za-z0-9._-]+$/.test(primary)) return null;
  const rawFallbacks = (env.GEMINI_FALLBACK_MODELS || "").trim();
  const fallbackList = rawFallbacks
    ? rawFallbacks.split(",").map((item) => item.trim()).filter(Boolean)
    : ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite"];
  return [primary, ...fallbackList.filter((m) => m !== primary && /^[A-Za-z0-9._-]+$/.test(m))];
}

async function callGeminiJson(key, models, instruction, evidence, responseSchema) {
  const payload = {
    systemInstruction: { parts: [{ text: instruction }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify(evidence) }] }],
    generationConfig: { maxOutputTokens: 1024, responseMimeType: "application/json", responseSchema },
  };
  for (const model of models) {
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        let detail = "";
        try {
          const err = (await response.json())?.error;
          if (err) detail = [err.status, err.message].filter(Boolean).join(": ");
        } catch { /* ignore body parse errors */ }
        console.warn(`Gemini HTTP ${response.status} (${model})${detail ? ": " + detail : ""}`);
        if ([404, 500, 502, 503, 504].includes(response.status)) continue;
        return null;
      }
      const candidate = (await response.json()).candidates?.[0];
      if (candidate?.finishReason !== "STOP") {
        console.warn(`Gemini incomplete response (${model}): ${candidate?.finishReason ?? "empty"}`);
        return null;
      }
      const output = candidate.content.parts.filter((part) => !part.thought).map((part) => part.text).join("");
      return JSON.parse(output);
    } catch (error) {
      console.warn(`Gemini request failed (${model}): ${error?.name ?? "Error"} ${error?.message ?? ""}`.trim());
      continue;
    }
  }
  return null;
}

async function geminiLocationChoice(input, env) {
  const engine = input.engine;
  if (engine !== undefined && engine !== null && engine !== "" && engine !== "local" && engine !== "gemini") {
    throw new RequestError("Chế độ xếp hạng không hợp lệ.");
  }
  if (engine === "local") return null;
  const location = locations.find((item) => item.id === input.location);
  const key = env.GEMINI_API_KEY?.trim();
  if (!key || !location || input.merchant || normalizeOrder(input.order)) return null;
  const models = geminiModels(env);
  if (!models) return "unavailable";
  const aliases = new Map([["ask", "ask"]]);
  const counters = nearby(location, false).map(({ shop, distance }, index) => {
    const id = "counter_" + (index + 1);
    aliases.set(id, shop.id);
    return { id, distanceM: Math.round(distance * 10) / 10 };
  });
  const instruction = "Choose the counter most consistent with the distance measurements. " +
    "Return ask if there is no clear winner or multiple counters are within the accuracy radius.";
  const parsed = await callGeminiJson(key, models, instruction, { accuracyM: location.accuracy, counters }, {
    type: "OBJECT", required: ["choice"],
    properties: { choice: { type: "STRING", enum: [...aliases.keys()] } },
  });
  return parsed ? (aliases.get(parsed.choice) ?? "unavailable") : "unavailable";
}

async function geminiAmountChoice(state, input, resolvedShopId, env) {
  const key = env.GEMINI_API_KEY?.trim();
  if (input.engine !== "gemini" || !key || (input.amount !== undefined && input.amount !== null && input.amount !== "")) return null;
  if (input.history !== true || state.historyCleared || normalizeOrder(input.order)) return null;
  const shop = (typeof input.merchant === "string" ? shopById(input.merchant) : null)
    ?? (typeof resolvedShopId === "string" ? shopById(resolvedShopId) : null);
  if (!shop) return null;
  const visits = [...(history[shop.id] || [])].sort((left, right) => right.count - left.count).slice(0, 2);
  const models = geminiModels(env);
  if (!visits.length || !models) return null;
  const location = locations.find((item) => item.id === input.location) ?? null;
  const aliases = new Map([["ask", null]]);
  const options = visits.map((visit, index) => {
    const id = "amount_" + (index + 1);
    aliases.set(id, visit.amount);
    return { id, amountVnd: visit.amount, count: visit.count, typicalHour: visit.hour };
  });
  const instruction = "Choose the most likely payment amount option based on visit frequency and current hour. " +
    "Return ask if there is no clear favorite. Keep reason short in Vietnamese (under 110 characters).";
  const parsed = await callGeminiJson(key, models, instruction, { currentHour: location?.hour ?? null, options }, {
    type: "OBJECT", required: ["choice", "reason"],
    properties: {
      choice: { type: "STRING", enum: [...aliases.keys()] },
      reason: { type: "STRING" },
    },
  });
  if (!parsed || !aliases.has(parsed.choice)) return null;
  const reason = String(parsed.reason ?? "").trim().slice(0, 140);
  if (parsed.choice === "ask") {
    return { status: "ask", reason: reason || "Gemini đề nghị để khách tự chọn số tiền." };
  }
  return {
    status: "suggested",
    amount: aliases.get(parsed.choice),
    source: "gemini",
    reason: reason || "Gemini chọn từ tần suất và khung giờ quen thuộc.",
  };
}

function allowedRemediationOptions(state, record, now) {
  const invoice = state.invoices.find((item) => item.code === record.order);
  const hasOpenInvoice = Boolean(invoice && invoice.status === "open");
  const hasReplacementActive = (state.paymentIntents ?? []).some(
    (item) => item.order === record.order && item.id !== record.intentId && item.status === "active" && item.expiresAt > now,
  );
  const options = [];
  if (hasOpenInvoice && !hasReplacementActive && record.remediation?.resolution?.action !== "reissue_intent") {
    options.push({
      id: "reissue_intent",
      label: `Khóa mã lỗi & phát hành QR mới cho ${record.order}`,
      description: "Giữ khóa vĩnh viễn mã QR hiện tại và tạo Payment Intent mới có chữ ký, nonce mới cho hóa đơn đang mở.",
    });
  }
  options.push({
    id: "recheck_slip",
    label: "Hỏi khách đối chiếu lại phiếu trên màn Thanh toán",
    description: "Giữ trạng thái chặn với mã hiện tại và hướng dẫn khách kiểm tra lại mã đơn in trên phiếu trước khi quét lại.",
  });
  options.push({
    id: "keep_hold",
    label: "Giữ nguyên Safety Hold & kết thúc rà soát",
    description: "Ghi nhận giữ nguyên Safety Hold trên hồ sơ TrustOps; không giải phóng giao dịch và không phát hành mã mới.",
  });
  return options;
}

function localRemediationAdvice(state, record, options, geminiUnavailable = false) {
  const reasons = record.policy?.reasonCodes ?? [];
  const shopName = shopById(record.merchantId)?.name ?? record.merchantId;
  const ids = options.map((item) => item.id);
  const pick = (preferred) => (ids.includes(preferred) ? preferred : ids[0]);

  let diagnosis = `Hồ sơ ${record.id} cho hóa đơn ${record.order} (${shopName}) đang tạm dừng để chờ xác minh thêm.`;
  let proposedFix = "Giữ trạng thái Safety Hold với mã QR hiện tại, đối chiếu lại phiếu thu ngân và chỉ đi tiếp khi có mã QR hợp lệ mới.";
  let followUpQuestion = `Bạn xác nhận muốn xử lý hồ sơ ${record.id} theo phương án nào dưới đây?`;
  let recommendedAction = pick("keep_hold");

  if (reasons.includes("INTENT_SIGNATURE_INVALID")) {
    diagnosis = `Chữ ký HMAC trên mã QR không khớp với bản ghi đã phát hành cho hóa đơn ${record.order} (có thể mã bị lỗi sao chép/in ấn hoặc bị chỉnh sửa).`;
    proposedFix = ids.includes("reissue_intent")
      ? `Giữ khóa vĩnh viễn mã QR bị lệch chữ ký này, kiểm tra quầy ${shopName} và phát hành một Payment Intent mới cho hóa đơn ${record.order}.`
      : `Giữ nguyên Safety Hold để khóa mã QR lệch chữ ký và kiểm tra lại mã trưng bày tại quầy ${shopName}.`;
    followUpQuestion = ids.includes("reissue_intent")
      ? `Bạn đã kiểm tra tại quầy ${shopName} chưa? Bạn muốn khóa mã lỗi và phát hành QR mới cho hóa đơn ${record.order}, hay giữ nguyên Safety Hold?`
      : `Bạn xác nhận giữ nguyên Safety Hold cho hồ sơ ${record.id} và kiểm tra lại mã QR tại quầy chứ?`;
    recommendedAction = pick("reissue_intent");
  } else if (reasons.includes("INTENT_MISMATCH")) {
    const slipNote = record.attemptedOrder && record.attemptedOrder !== record.order
      ? `phiếu ${record.attemptedOrder}`
      : "một phiếu/quầy khác";
    diagnosis = `Mã QR đã ký thuộc hóa đơn ${record.order} nhưng đang được quét cùng ${slipNote} nên dữ liệu không khớp.`;
    proposedFix = `Giữ chặn lượt quét lệch hiện tại, đề nghị khách kiểm tra lại mã in trên ${slipNote} rồi đối chiếu đúng QR tương ứng với hóa đơn của khách.`;
    followUpQuestion = `Bạn muốn hướng dẫn khách đối chiếu lại ${slipNote} ở màn Thanh toán, giữ nguyên Safety Hold, hay phát hành lại QR mới cho hóa đơn ${record.order}?`;
    recommendedAction = pick("recheck_slip");
  } else if (reasons.includes("INTENT_EXPIRED")) {
    diagnosis = `Payment Intent cho hóa đơn ${record.order} đã quá thời hạn hiệu lực 5 phút nên không thể mở bản xem trước.`;
    proposedFix = ids.includes("reissue_intent")
      ? `Giữ đóng mã hết hạn và phát hành một Payment Intent mới cho hóa đơn ${record.order} để khách quét lại.`
      : `Giữ đóng mã hết hạn và kiểm tra trạng thái hóa đơn ${record.order} tại quầy thu ngân.`;
    followUpQuestion = ids.includes("reissue_intent")
      ? `Khách vẫn đang chờ thanh toán hóa đơn ${record.order} chứ? Bạn có muốn phát hành Payment Intent mới không?`
      : `Bạn xác nhận giữ đóng hồ sơ hết hạn này chứ?`;
    recommendedAction = pick("reissue_intent");
  } else if (reasons.includes("CASE_REVIEWED_KEEP_HOLD") || reasons.includes("INTENT_HELD")) {
    diagnosis = `Mã QR của hóa đơn ${record.order} đã bị khóa ở trạng thái Safety Hold nên mọi lượt quét lại đều tiếp tục bị chặn.`;
    proposedFix = ids.includes("reissue_intent")
      ? `Không mở khóa lại mã QR cũ; nếu khách cần thanh toán hóa đơn ${record.order}, hãy phát hành một Payment Intent hoàn toàn mới.`
      : `Giữ nguyên trạng thái chặn cho mã QR cũ và ghi nhận kết thúc rà soát.`;
    followUpQuestion = ids.includes("reissue_intent")
      ? `Bạn muốn phát hành một Payment Intent mới cho hóa đơn ${record.order} (giữ khóa mã cũ), hay vẫn giữ nguyên trạng thái đóng?`
      : `Bạn xác nhận giữ nguyên Safety Hold cho hồ sơ ${record.id} chứ?`;
    recommendedAction = pick("keep_hold");
  }

  return {
    source: "local_advisor",
    authority: "advisory-only",
    geminiFallback: geminiUnavailable,
    diagnosis,
    proposedFix,
    followUpQuestion,
    recommendedAction,
    options,
  };
}

async function geminiRemediationAdvice(state, input, now, env) {
  const engine = input.engine;
  if (engine !== undefined && engine !== null && engine !== "" && engine !== "local" && engine !== "gemini") {
    throw new RequestError("Chế độ tư vấn không hợp lệ.");
  }
  if (!TRUSTFLOW_CASE_ID.test(input.caseId ?? "")) {
    throw new RequestError("Mã case TrustFlow chưa hợp lệ.");
  }
  const record = (state.cases ?? []).find((item) => item.id === input.caseId);
  if (!record) throw new RequestError("Không tìm thấy case TrustFlow.", 404);
  if (!["held", "reviewed"].includes(record.status) && record.policy?.decision !== "HOLD") {
    throw new RequestError("Chỉ case đang tạm giữ hoặc cần rà soát mới cần đề xuất xử lý lỗi.", 409);
  }
  const options = allowedRemediationOptions(state, record, now);
  if (engine === "local") return { mode: "local", advice: null };
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return { mode: "local", advice: null };
  const models = geminiModels(env);
  if (!models) return { mode: "gemini_unavailable", advice: null };

  const shopName = shopById(record.merchantId)?.name ?? record.merchantId;
  const allowedIds = options.map((item) => item.id);
  const evidence = {
    caseId: record.id,
    order: record.order,
    attemptedOrder: record.attemptedOrder ?? null,
    merchant: shopName,
    caseStatus: record.status,
    policyDecision: record.policy?.decision ?? "HOLD",
    reasonCodes: record.policy?.reasonCodes ?? [],
    failedSteps: (record.agentRun ?? [])
      .filter((item) => item.status !== "passed")
      .map((item) => ({ agent: item.agent, status: item.status, authority: item.authority })),
    allowedActions: options.map(({ id, label }) => ({ id, label })),
  };
  const instruction =
    "You are an advisory-only TrustOps assistant for a simulated payment verification demo. " +
    "Explain the detected issue calmly and neutrally in Vietnamese (never accuse fraud without proof), " +
    "propose a concrete safe fix (never suggest silently releasing a HOLD or moving money automatically), " +
    "and ask a direct confirmation question back to the user/operator so they choose one of allowedActions. " +
    "Keep diagnosis under 220 chars, proposedFix under 250 chars, and followUpQuestion under 220 chars.";

  const parsed = await callGeminiJson(key, models, instruction, evidence, {
    type: "OBJECT",
    required: ["diagnosis", "proposedFix", "followUpQuestion", "recommendedAction"],
    properties: {
      diagnosis: { type: "STRING" },
      proposedFix: { type: "STRING" },
      followUpQuestion: { type: "STRING" },
      recommendedAction: { type: "STRING", enum: allowedIds },
    },
  });
  if (!parsed || !allowedIds.includes(parsed.recommendedAction)) {
    return { mode: "gemini_unavailable", advice: null };
  }
  const diagnosis = String(parsed.diagnosis ?? "").trim().slice(0, 260);
  const proposedFix = String(parsed.proposedFix ?? "").trim().slice(0, 300);
  const followUpQuestion = String(parsed.followUpQuestion ?? "").trim().slice(0, 260);
  if (!diagnosis || !proposedFix || !followUpQuestion) {
    return { mode: "gemini_unavailable", advice: null };
  }
  return {
    mode: "gemini",
    advice: {
      source: "gemini",
      authority: "advisory-only",
      geminiFallback: false,
      diagnosis,
      proposedFix,
      followUpQuestion,
      recommendedAction: parsed.recommendedAction,
      options,
    },
  };
}

function allowedCheckoutFixOptions(state, input) {
  const scenarioObj = scenarios.find((item) => item.id === input.scenarioId) ?? null;
  const orderCode = normalizeOrder(input.order);
  const openInvoice = orderCode ? state.invoices.find((item) => item.code === orderCode && item.status === "open") : null;
  const expectedOrder = scenarioObj?.expectedOrder ? normalizeOrder(scenarioObj.expectedOrder) : "";
  const openExpected = expectedOrder ? state.invoices.find((item) => item.code === expectedOrder && item.status === "open") : null;
  const hasHoldCase = Boolean(input.policy?.decision === "HOLD" && input.hasCase);
  const fields = Array.isArray(input.fields) ? input.fields : [];
  const hasPendingInvoice = fields.some((item) => item?.status === "pending" && /mã đơn|số tiền/i.test(item.label || ""));
  const message = String(input.message || "");
  const missingAmount = /chọn một mức từng trả|nhập số tiền/i.test(message);
  const isExternalReview = Boolean(input.paymentQr && input.status === "needs_review");
  const isExternalUnsupported = !input.paymentQr && /ngoài định dạng|chưa hỗ trợ|liên kết/i.test(message);

  const options = [];
  if (hasHoldCase) {
    options.push({
      id: "open_trustops",
      label: "Mở hồ sơ TrustOps để xem AI chẩn đoán & xử lý HOLD",
      description: "Chuyển sang màn TrustOps để xem Agent Run, dấu vết sự kiện và xác nhận khóa mã lỗi hoặc cấp QR mới.",
    });
  }
  if (!orderCode && openExpected && (hasPendingInvoice || input.scenarioId === "missing-slip")) {
    options.push({
      id: "lookup_slip",
      label: `Tra mã phiếu ${openExpected.code} & kiểm tra lại QR`,
      description: `Lấy số tiền độc lập từ hóa đơn thu ngân ${openExpected.code} (${money(openExpected.amount)}) rồi đối chiếu lại QR.`,
      order: openExpected.code,
    });
  }
  if (openInvoice && !hasHoldCase && (input.status === "mismatch" || /CRC|liên kết|định dạng|chưa hỗ trợ/i.test(message))) {
    options.push({
      id: "switch_invoice_qr",
      label: `Đổi sang QR hóa đơn hợp lệ (${openInvoice.code}) & kiểm tra lại`,
      description: `Bỏ mã QR bị lỗi/lệch hiện tại và lấy đúng QR hóa đơn ${openInvoice.code} (${money(openInvoice.amount)}) từ thu ngân để đối chiếu lại.`,
      order: openInvoice.code,
    });
  }
  if (missingAmount) {
    options.push({
      id: "enter_amount",
      label: "Quay lại chọn mức gợi ý hoặc nhập số tiền",
      description: "Mở lại bước 1 và đặt con trỏ vào ô số tiền để chọn mức tham khảo hoặc nhập số tiền cần trả.",
    });
  }
  if (isExternalReview || isExternalUnsupported) {
    options.push({
      id: "verify_external",
      label: "Tạm dừng & tự đối chiếu trên ứng dụng ngân hàng/MoMo",
      description: "Không mở bản xem trước trong bản demo; ghi nhận tạm dừng để bạn kiểm tra trực tiếp chủ tài khoản với thu ngân.",
    });
  }
  options.push({
    id: "edit_payment",
    label: "Quay lại bước 1 để chỉnh quầy, phiếu hoặc quét QR khác",
    description: "Quay về màn hình nhập thông tin để chọn lại quầy, sửa mã phiếu hoặc quét một mã QR khác.",
  });
  return options;
}

function localCheckoutFixAdvice(state, input, options, geminiUnavailable = false) {
  const ids = options.map((item) => item.id);
  const pick = (preferred) => (ids.includes(preferred) ? preferred : ids[0]);
  const orderCode = normalizeOrder(input.order);
  const fields = Array.isArray(input.fields) ? input.fields : [];
  const mismatchLabels = fields.filter((item) => item?.status === "mismatch").map((item) => item.label);
  const message = String(input.message || "");
  const reasons = input.policy?.reasonCodes ?? [];

  let diagnosis = message || "Thông tin đọc từ mã QR hiện chưa đủ căn cứ khớp với hồ sơ quầy hoặc hóa đơn.";
  let proposedFix = "Tạm dừng trước khi xác nhận, đối chiếu lại phiếu thu ngân và quét lại mã QR hợp lệ tại quầy.";
  let followUpQuestion = "Bạn muốn áp dụng phương án xử lý nào dưới đây để tiếp tục an toàn?";
  let recommendedAction = pick("edit_payment");

  if (input.policy?.decision === "HOLD") {
    const why = reasons.includes("INTENT_SIGNATURE_INVALID")
      ? "Chữ ký HMAC trên Payment Intent QR không khớp bản ghi đã phát hành."
      : reasons.includes("INTENT_MISMATCH")
        ? "Payment Intent QR thuộc một hóa đơn khác với phiếu bạn đang thanh toán."
        : "Yêu cầu thanh toán có chữ ký đang ở trạng thái tạm giữ an toàn (HOLD).";
    diagnosis = why;
    proposedFix = "Không tiếp tục xác nhận trên mã này; mở hồ sơ TrustOps để rà soát lỗi, khóa mã cũ và cấp mã mới nếu cần.";
    followUpQuestion = "Bạn có muốn mở hồ sơ TrustOps ngay để xem đề xuất xử lý chi tiết cho trường hợp tạm giữ này không?";
    recommendedAction = pick("open_trustops");
  } else if (ids.includes("lookup_slip")) {
    const slipOpt = options.find((item) => item.id === "lookup_slip");
    diagnosis = "Mã QR chứa thông tin hóa đơn nhưng phiên hiện tại chưa có phiếu thu ngân để đối chiếu độc lập.";
    proposedFix = `Tra mã phiếu ${slipOpt.order} từ thu ngân để lấy số tiền gốc rồi kiểm tra lại mã QR.`;
    followUpQuestion = `Bạn có đang cầm phiếu ${slipOpt.order} không? Bạn muốn agent tra mã phiếu ${slipOpt.order} và đối chiếu lại ngay chứ?`;
    recommendedAction = "lookup_slip";
  } else if (input.paymentQr && input.status === "mismatch") {
    diagnosis = `Mã ${input.paymentQr.format} ghi số tiền lệch với hóa đơn ${orderCode || "đã chọn"} nên hệ thống đã dừng trước bước xác nhận.`;
    proposedFix = ids.includes("switch_invoice_qr")
      ? `Không trả theo mã ${input.paymentQr.format} bị lệch giá; lấy đúng QR hóa đơn ${orderCode} từ thu ngân để đối chiếu lại.`
      : "Không xác nhận giao dịch lệch giá; đối chiếu lại số tiền hóa đơn với thu ngân trước khi quét lại.";
    followUpQuestion = ids.includes("switch_invoice_qr")
      ? `Bạn muốn bỏ mã ${input.paymentQr.format} lệch giá và đổi sang QR hóa đơn hợp lệ (${orderCode}) để kiểm tra lại không?`
      : "Bạn muốn quay lại bước 1 để đối chiếu lại hóa đơn và quét mã khác không?";
    recommendedAction = pick("switch_invoice_qr");
  } else if (input.paymentQr && input.status === "needs_review") {
    diagnosis = `Đã đọc được ${input.paymentQr.format}, nhưng hồ sơ demo chưa liên kết tài khoản ngân hàng/MoMo thật để khẳng định chủ tài khoản.`;
    proposedFix = "Tạm dừng tạo bản xem trước; kiểm tra trực tiếp tên chủ tài khoản nhận tiền với thu ngân trong ứng dụng ngân hàng hoặc MoMo.";
    followUpQuestion = "Bạn muốn ghi nhận tạm dừng để tự đối chiếu trên ứng dụng thanh toán, hay quay lại bước 1 dùng QR hóa đơn của quầy?";
    recommendedAction = pick("verify_external");
  } else if (/CRC/i.test(message)) {
    diagnosis = "Chuỗi mã QR không vượt qua kiểm tra toàn vẹn CRC nên nội dung mã có thể đã bị hỏng hoặc in sai.";
    proposedFix = ids.includes("switch_invoice_qr")
      ? `Bỏ mã QR bị lỗi CRC và lấy lại QR hóa đơn hợp lệ (${orderCode}) trực tiếp từ thu ngân để quét lại.`
      : "Bỏ mã bị lỗi CRC và yêu cầu thu ngân hiển thị lại mã QR mới.";
    followUpQuestion = ids.includes("switch_invoice_qr")
      ? `Bạn muốn đổi sang QR hóa đơn hợp lệ (${orderCode}) từ thu ngân và kiểm tra lại ngay không?`
      : "Bạn muốn quay lại bước 1 để quét một mã QR khác không?";
    recommendedAction = pick("switch_invoice_qr");
  } else if (/ngoài định dạng|chưa hỗ trợ|liên kết/i.test(message)) {
    diagnosis = "Mã QR chứa liên kết ngoài hoặc định dạng không thuộc kênh thanh toán được hỗ trợ trong bản demo.";
    proposedFix = ids.includes("switch_invoice_qr")
      ? `Không truy cập liên kết lạ; đổi sang QR hóa đơn hợp lệ (${orderCode}) do thu ngân cung cấp để đối chiếu lại.`
      : "Không mở đường dẫn ngoài; kiểm tra lại mã QR chính thức tại quầy thu ngân.";
    followUpQuestion = ids.includes("switch_invoice_qr")
      ? `Bạn muốn bỏ mã chứa liên kết ngoài và đổi sang QR hóa đơn hợp lệ (${orderCode}) để kiểm tra lại không?`
      : "Bạn muốn ghi nhận tạm dừng hay quay lại bước 1 để quét mã khác?";
    recommendedAction = pick("switch_invoice_qr");
  } else if (input.status === "mismatch" && mismatchLabels.length) {
    const diffText = mismatchLabels.join(", ").toLowerCase();
    diagnosis = `Phát hiện sai lệch ở mục ${diffText} giữa dữ liệu đọc từ QR và hồ sơ/hóa đơn ${orderCode || "của quầy"}.`;
    proposedFix = ids.includes("switch_invoice_qr")
      ? `Không bấm xác nhận với mã bị lệch ${diffText}; đổi sang QR hóa đơn hợp lệ (${orderCode}) từ thu ngân và đối chiếu lại từng dòng.`
      : `Không xác nhận giao dịch bị lệch ${diffText}; kiểm tra lại với thu ngân và quét đúng mã của đơn.`;
    followUpQuestion = ids.includes("switch_invoice_qr")
      ? `Bạn muốn đổi sang QR hóa đơn hợp lệ (${orderCode}) để đối chiếu lại thay cho mã bị lệch ${diffText} này không?`
      : "Bạn muốn quay lại bước 1 để kiểm tra lại quầy, phiếu hoặc quét mã khác không?";
    recommendedAction = pick("switch_invoice_qr");
  } else if (ids.includes("enter_amount")) {
    diagnosis = "Quầy dùng QR tĩnh chưa ghi sẵn số tiền và chưa có mức tiền bạn chọn cho lần mua này.";
    proposedFix = "Quay lại bước 1 để chọn mức từng trả được gợi ý hoặc nhập đúng số tiền của lần mua này.";
    followUpQuestion = "Bạn có muốn quay lại ô số tiền để nhập hoặc chọn mức đề xuất rồi kiểm tra lại QR không?";
    recommendedAction = "enter_amount";
  }

  return {
    source: "local_advisor",
    authority: "advisory-only",
    geminiFallback: geminiUnavailable,
    diagnosis,
    proposedFix,
    followUpQuestion,
    recommendedAction,
    options,
  };
}

async function geminiCheckoutFixAdvice(state, input, env) {
  const engine = input.engine;
  if (engine !== undefined && engine !== null && engine !== "" && engine !== "local" && engine !== "gemini") {
    throw new RequestError("Chế độ tư vấn không hợp lệ.");
  }
  if (!["mismatch", "needs_review"].includes(input.status)) {
    throw new RequestError("Chỉ kết quả bị lệch hoặc cần xác minh mới cần đề xuất xử lý.", 409);
  }
  const options = allowedCheckoutFixOptions(state, input);
  if (engine === "local") return { mode: "local", advice: null, options };
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return { mode: "local", advice: null, options };
  const models = geminiModels(env);
  if (!models) return { mode: "gemini_unavailable", advice: null, options };

  const allowedIds = options.map((item) => item.id);
  const evidence = {
    scenarioId: typeof input.scenarioId === "string" ? input.scenarioId.slice(0, 40) : null,
    status: input.status,
    order: normalizeOrder(input.order) || null,
    merchant: shopById(input.merchantId)?.name ?? null,
    message: String(input.message || "").slice(0, 220),
    mismatchedFields: (Array.isArray(input.fields) ? input.fields : [])
      .filter((item) => item && item.status !== "match")
      .slice(0, 6)
      .map((item) => ({
        label: String(item.label || "").slice(0, 40),
        expected: String(item.expected || "").slice(0, 60),
        observed: String(item.observed || "").slice(0, 60),
        status: String(item.status || "").slice(0, 20),
      })),
    externalQrFormat: input.paymentQr?.format ? String(input.paymentQr.format).slice(0, 60) : null,
    policyDecision: input.policy?.decision ?? null,
    reasonCodes: Array.isArray(input.policy?.reasonCodes) ? input.policy.reasonCodes.slice(0, 6) : [],
    allowedActions: options.map(({ id, label }) => ({ id, label })),
  };
  const instruction =
    "You are an advisory-only payment verification assistant helping a customer in a simulated QR payment demo. " +
    "Explain the detected QR/invoice issue calmly and neutrally in Vietnamese (never accuse fraud without proof), " +
    "propose a concrete safe fix (never tell the user to ignore a mismatch or bypass Safety Hold), " +
    "and ask a direct confirmation question back to the user so they choose one of allowedActions. " +
    "Keep diagnosis under 200 chars, proposedFix under 240 chars, and followUpQuestion under 210 chars.";

  const parsed = await callGeminiJson(key, models, instruction, evidence, {
    type: "OBJECT",
    required: ["diagnosis", "proposedFix", "followUpQuestion", "recommendedAction"],
    properties: {
      diagnosis: { type: "STRING" },
      proposedFix: { type: "STRING" },
      followUpQuestion: { type: "STRING" },
      recommendedAction: { type: "STRING", enum: allowedIds },
    },
  });
  if (!parsed || !allowedIds.includes(parsed.recommendedAction)) {
    return { mode: "gemini_unavailable", advice: null, options };
  }
  const diagnosis = String(parsed.diagnosis ?? "").trim().slice(0, 240);
  const proposedFix = String(parsed.proposedFix ?? "").trim().slice(0, 280);
  const followUpQuestion = String(parsed.followUpQuestion ?? "").trim().slice(0, 240);
  if (!diagnosis || !proposedFix || !followUpQuestion) {
    return { mode: "gemini_unavailable", advice: null, options };
  }
  return {
    mode: "gemini",
    options,
    advice: {
      source: "gemini",
      authority: "advisory-only",
      geminiFallback: false,
      diagnosis,
      proposedFix,
      followUpQuestion,
      recommendedAction: parsed.recommendedAction,
      options,
    },
  };
}

function resolveIntent(state, input, trace, locationChoice) {
  const code = normalizeOrder(input.order);
  const manual = input.merchant ? shopById(input.merchant) : null;
  const location = input.location ? locations.find((item) => item.id === input.location) : null;
  if (input.merchant && !manual) throw new RequestError("Quầy đã chọn không tồn tại.");
  if (input.location && !location) throw new RequestError("Vị trí mô phỏng đã chọn không tồn tại.");

  if (code) {
    const invoice = state.invoices.find((item) => item.code === code);
    addTrace(trace, "lookup_invoice", "Tra hóa đơn thu ngân", invoice ? "Tìm thấy " + code + " với số tiền " + money(invoice.amount) + "." : "Chưa tìm thấy hóa đơn " + code + ".");
    if (!invoice) return { prompt: "Kiểm tra mã trên phiếu của quầy và nhập lại." };
    const shop = shopById(invoice.shop);
    if (manual && manual.id !== shop.id) {
      return { prompt: "Mã " + code + " thuộc " + shop.name + ". Hãy kiểm tra quầy đã chọn.", candidates: [shop, manual] };
    }
    if (invoice.status !== "open") {
      return { prompt: "Hóa đơn này đã được thanh toán. Bạn có thể xem lại giao dịch hoặc dùng một hóa đơn mới." };
    }
    return { shop, invoice, source: "invoice" };
  }
  if (manual) {
    addTrace(trace, "select_merchant", "Nhận quầy khách chọn", manual.name + " được dùng để tra hồ sơ.");
    return { shop: manual, source: "manual" };
  }
  if (!location) {
    addTrace(trace, "request_context", "Hỏi quầy hoặc mã đơn", "Phiên chưa bật vị trí mô phỏng.");
    return { prompt: "Chọn quầy hoặc nhập mã đơn trên phiếu.", candidates: shops };
  }

  const withHistory = input.history === true && !state.historyCleared;
  const ranked = nearby(location, withHistory);
  addTrace(trace, "nearby_merchants", "Tìm quầy trong vùng vị trí", ranked.length + " quầy gần điểm mô phỏng, sai số ±" + location.accuracy + " m.");
  addTrace(trace, "rank_merchants", "Xếp hạng quầy", withHistory ? "Dùng khoảng cách, lượt mua và khung giờ trong lịch sử mô phỏng." : "Dùng khoảng cách ước tính.");
  const [first, second] = ranked;
  const overlaps = second && first.distance <= location.accuracy && second.distance <= location.accuracy;
  const tooClose = second && first.score - second.score < .10;
  if (locationChoice == null) {
    addTrace(trace, "local_ranker", "Đề xuất cục bộ", "Máy chủ đang dùng mô hình xếp hạng cục bộ.");
  } else {
    const selected = shopById(locationChoice);
    let message = "Chưa lấy được đề xuất từ Gemini. Hãy dùng mã trên phiếu hoặc chọn quầy.";
    if (selected) message = "Gemini đề xuất " + selected.name + " từ khoảng cách và sai số mô phỏng.";
    if (locationChoice === "ask") message = "Gemini cần thêm căn cứ để xác định quầy.";
    addTrace(trace, "gemini", "Tham khảo Gemini", message);
  }
  const disagrees = locationChoice != null && locationChoice !== first?.shop.id;
  if (!first || overlaps || tooClose || first.distance > location.accuracy + 12 || disagrees) {
    const candidates = ranked.map((entry) => entry.shop);
    const prompt = overlaps
      ? "Cả hai quầy cùng nằm trong vùng sai số. Nhập mã trên phiếu hoặc chọn đúng quầy."
      : "Nhập mã trên phiếu hoặc chọn quầy để xác định nơi thanh toán.";
    addTrace(trace, "request_context", "Yêu cầu thêm căn cứ", prompt);
    return { prompt, candidates: candidates.length ? candidates : shops };
  }
  return { shop: first.shop, source: "ranked" };
}

function localSuggestedAmount(shop, location, visits) {
  if (!visits.length) return null;
  let best = visits[0];
  let bestScore = -1;
  for (const visit of visits) {
    const score = location
      ? visit.count + Math.max(0, 1 - Math.abs(visit.hour - location.hour) / 4) * 2
      : visit.count;
    if (score > bestScore || (score === bestScore && visit.count > best.count)) {
      best = visit;
      bestScore = score;
    }
  }
  const reason = location
    ? `Đã trả ${best.count} lần quanh khung ${best.hour}h tại ${shop.name}.`
    : `Mức thường trả nhất tại ${shop.name} (${best.count} lần).`;
  return { amount: best.amount, source: "local_ranker", reason };
}

function suggestion(state, intent, input, trace, amountSuggestion = null) {
  if (!intent.shop) {
    return { status: "needs_context", prompt: intent.prompt, candidates: (intent.candidates || shops).map(publicShop), trace };
  }
  const visits = intent.invoice || input.history !== true || state.historyCleared
    ? []
    : [...(history[intent.shop.id] || [])].sort((left, right) => right.count - left.count).slice(0, 2);
  const suggestions = visits.map(({ amount, count }) => ({ amount, count }));
  const location = input.location ? locations.find((item) => item.id === input.location) ?? null : null;
  let suggestedAmount = null;
  if (!intent.invoice && visits.length) {
    if (amountSuggestion?.status === "suggested") {
      suggestedAmount = {
        amount: amountSuggestion.amount,
        source: amountSuggestion.source,
        reason: amountSuggestion.reason,
      };
    } else if (amountSuggestion?.status === "ask") {
      suggestedAmount = null;
    } else {
      suggestedAmount = localSuggestedAmount(intent.shop, location, visits);
    }
  }
  addTrace(trace, "merchant_profile", "Tra hồ sơ quầy", "Người nhận đã đăng ký của " + intent.shop.name + " là " + mask(intent.shop.payee) + ".");
  if (intent.invoice) {
    addTrace(trace, "amount_source", "Lấy số tiền hóa đơn", money(intent.invoice.amount) + " từ hóa đơn " + intent.invoice.code + ".");
  } else {
    addTrace(trace, "amount_source", "Chuẩn bị lựa chọn số tiền", suggestions.length ? "Có " + suggestions.length + " mức từng trả tại quầy." : "Để khách nhập số tiền lần mua này.");
    if (suggestedAmount) {
      const title = suggestedAmount.source === "gemini" ? "Gemini đề xuất số tiền" : "Đề xuất số tiền";
      addTrace(trace, "suggest_amount", title, `Đề xuất ${money(suggestedAmount.amount)} — ${suggestedAmount.reason} Khách vẫn có thể sửa.`);
    } else if (amountSuggestion?.status === "ask") {
      addTrace(trace, "suggest_amount", "Gemini hỏi số tiền", amountSuggestion.reason);
    }
  }
  return {
    status: "identified",
    merchant: publicShop(intent.shop),
    recipient: mask(intent.shop.payee),
    invoice: intent.invoice ? publicInvoice(intent.invoice) : null,
    source: intent.source,
    amounts: suggestions,
    suggestedAmount,
    trace,
  };
}

function crc16(text) {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      const top = crc & 0x8000;
      crc = (crc << 1) & 0xffff;
      if (top) crc ^= 0x1021;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function demoPayload({ payee, amount = 0, order = "-" }) {
  const content = ["QDEMO1", order === "-" ? "STATIC" : "INVOICE", payee, amount, order].join("|");
  return content + "|" + crc16(content);
}

const invalidPaymentQr = "Cấu trúc QR thanh toán chưa hợp lệ.";

const bankBins = {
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
};

function readTlv(text) {
  // EMV lengths count Unicode characters. CRC uses their UTF-8 bytes.
  const chars = Array.from(text);
  const fields = new Map();
  let offset = 0;
  while (offset < chars.length) {
    const header = chars.slice(offset, offset + 4).join("");
    if (!/^[0-9]{4}$/.test(header)) throw new Error(invalidPaymentQr);
    const tag = header.slice(0, 2);
    const size = Number(header.slice(2));
    offset += 4;
    if (!size || offset + size > chars.length || fields.has(tag)) throw new Error(invalidPaymentQr);
    fields.set(tag, chars.slice(offset, offset + size).join(""));
    offset += size;
  }
  return fields;
}

function readEmv(text) {
  const fields = readTlv(text);
  if (!text.startsWith("000201") || [...fields.keys()].at(-1) !== "63"
      || !/^[0-9A-F]{4}$/.test(fields.get("63"))) throw new Error(invalidPaymentQr);
  if (crc16(text.slice(0, -4)) !== text.slice(-4)) {
    throw new Error("CRC của QR không khớp. Hãy kiểm tra lại ảnh hoặc mã tại quầy.");
  }
  const rails = [...fields.keys()].filter((tag) => tag >= "02" && tag <= "51");
  const currency = fields.get("53"), country = fields.get("58"), amount = fields.get("54");
  if (!rails.length || !/^[0-9]{3}$/.test(currency ?? "") || !/^[A-Z]{2}$/.test(country ?? "")
      || ![undefined, "11", "12"].includes(fields.get("01"))
      || (amount !== undefined && (amount.length > 13 || !/^[0-9]+(?:\.[0-9]*)?$/.test(amount) || !/[1-9]/.test(amount)))) {
    throw new Error(invalidPaymentQr);
  }
  const extra = readTlv(fields.get("62") ?? "");
  const alternate = readTlv(fields.get("64") ?? "");
  const info = {
    format: "EMVCo MPM", crc: "Khớp", country, currency, amount,
    merchantName: fields.get("59") ?? alternate.get("01"), city: fields.get("60") ?? alternate.get("02"),
    bill: extra.get("01"), reference: extra.get("05"), purpose: extra.get("08"),
    initiation: { "11": "Tĩnh", "12": "Động" }[fields.get("01")],
  };
  for (const tag of rails) {
    if (tag < "26") continue;
    const network = readTlv(fields.get(tag));
    if (!network.get("00")) throw new Error(invalidPaymentQr);
    if (tag !== "38" || network.get("00") !== "A000000727") continue;
    const recipient = readTlv(network.get("01") ?? "");
    const bank = recipient.get("00"), account = recipient.get("01");
    const service = network.get("02") ?? "QRPUSH";
    if (!/^[0-9]{6}$/.test(bank ?? "") || !account || Array.from(account).length > 19) throw new Error(invalidPaymentQr);
    if (!["QRIBFTTA", "QRIBFTTC", "QRPUSH"].includes(service)) throw new Error("Chưa hỗ trợ dịch vụ NAPAS ghi trong QR.");
    const chars = Array.from(account);
    Object.assign(info, { format: "VietQR / NAPAS", bankBin: bank, service,
      recipient: chars.length > 4 ? "•••• " + chars.slice(-4).join("") : "••••" });
    if (bankBins[bank]) info.bankName = bankBins[bank];
  }
  return info;
}

function readPaymentQr(text) {
  if (typeof text !== "string" || !text || new TextEncoder().encode(text).length > 2953
      || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text)) throw new Error(invalidPaymentQr);
  if (text.startsWith("00")) return readEmv(text);
  if (text.startsWith("2|99|")) {
    const parts = text.split("|");
    if (![8, 10].includes(parts.length) || (parts.length === 10 && parts[9] !== "transfer_myqr")
        || !/^(?:0[0-9]{9}|\+?84[0-9]{9})$/.test(parts[2]) || parts[5] !== "0" || parts[6] !== "0"
        || !/^[0-9]{0,13}$/.test(parts[7])) throw new Error("Cấu trúc QR nhận tiền cá nhân MoMo chưa được hỗ trợ.");
    const info = { format: "MoMo cá nhân (2|99)", recipient: "•••• " + parts[2].slice(-4), currency: "704" };
    if (parts[3]) info.merchantName = parts[3];
    if (Number(parts[7]) > 0) info.amount = parts[7];
    if (parts.length === 10 && parts[8]) info.purpose = parts[8];
    return info;
  }
  if (/^https:\/\/(?:(?:test-)?payment|nhantien|me)\.momo\.vn\/[^/\\\s]/i.test(text) && !/[\\\s]/.test(text)) {
    const parsed = new URL(text);
    const info = { format: "Liên kết thanh toán MoMo", host: parsed.hostname };
    if (parsed.hostname === "nhantien.momo.vn" || parsed.hostname === "me.momo.vn") {
      const segment = parsed.pathname.replace(/^\/+/, "").split("/")[0];
      if (segment) info.recipient = Array.from(segment).length > 4 ? "•••• " + Array.from(segment).slice(-4).join("") : "••••";
      const rawAmount = parsed.searchParams.get("amount") ?? parsed.searchParams.get("a");
      if (rawAmount && /^[1-9][0-9]{0,12}$/.test(rawAmount)) {
        info.amount = rawAmount;
        info.currency = "704";
      }
      const rawNote = parsed.searchParams.get("note") ?? parsed.searchParams.get("message");
      if (rawNote) info.purpose = rawNote;
    }
    return info;
  }
  throw new Error("Chưa hỗ trợ định dạng QR này.");
}

function externalScan(qr) {
  if (typeof qr?.payload === "string") {
    return !qr.payload.startsWith("QDEMO1|") && !qr.payload.startsWith(TRUSTFLOW_PREFIX + "|");
  }
  return qr?.kind === "unsupported" || qr?.kind === "undecodable";
}

export function parseQr(input) {
  if (input?.kind === "undecodable") return { problem: "Chưa đọc được QR trong ảnh. Hãy chụp lại hoặc dùng ảnh rõ hơn." };
  const payload = input?.payload;
  if (typeof payload === "string" && payload.startsWith(TRUSTFLOW_PREFIX + "|")) {
    const parts = payload.split("|");
    const [, intentId, signature] = parts;
    if (parts.length !== 3 || !TRUSTFLOW_ID.test(intentId || "") || !TRUSTFLOW_SIGNATURE.test(signature || "")) {
      return { problem: "Cấu trúc Payment Intent QR chưa hợp lệ." };
    }
    return { kind: "TRUSTFLOW", intentId, signature };
  }
  if (externalScan(input)) {
    if (input.kind === "unsupported" && !payload) return { problem: "Chưa hỗ trợ định dạng QR này." };
    try {
      return { kind: "EXTERNAL", paymentQr: readPaymentQr(payload) };
    } catch (error) {
      return { problem: error.message };
    }
  }
  if (typeof payload !== "string" || !payload.startsWith("QDEMO1|")) {
    return { problem: "QR nằm ngoài định dạng thanh toán mô phỏng. Hãy kiểm tra lại mã tại quầy." };
  }
  if (payload.length > 128) return { problem: "Cấu trúc QR mô phỏng chưa hợp lệ." };
  const parts = payload.split("|");
  const [, kind, recipient, amount, order, checksum] = parts;
  const validAmount = /^(0|[1-9][0-9]{0,7})$/.test(amount || "") && Number(amount) <= MAX_AMOUNT;
  const validKind = (kind === "STATIC" && order === "-" && amount === "0")
    || (kind === "INVOICE" && order !== "-" && SAFE_ID.test(order || "") && Number(amount) > 0);
  if (parts.length !== 6 || !PAYEE_ID.test(recipient || "") || !validAmount || !validKind || !/^[0-9A-F]{4}$/.test(checksum || "")) {
    return { problem: "Cấu trúc QR mô phỏng chưa hợp lệ." };
  }
  if (crc16(parts.slice(0, -1).join("|")) !== checksum) {
    return { problem: "Mã có lỗi kiểm tra toàn vẹn CRC. Hãy lấy lại QR tại quầy." };
  }
  return { kind, recipient, amount: Number(amount) || null, order: order === "-" ? null : order };
}

function field(label, expected, observed, status) {
  return { label, expected, observed, status };
}

function createPreview(state, shop, invoice, amount, now, intentId = null) {
  const draft = {
    id: crypto.randomUUID(),
    merchantId: shop.id,
    recipient: shop.payee,
    amount,
    amountSource: invoice ? "Hóa đơn " + invoice.code : "Khách chọn hoặc nhập",
    order: invoice?.code ?? null,
    expiresAt: now + DRAFT_TTL,
  };
  if (intentId) draft.intentId = intentId;
  state.draft = draft;
  return draft;
}

async function checkPaymentIntent(state, context, intent, qr, trace, now, env) {
  const agentRun = [agentRunEntry(
    "QR Forensics Agent", "QR DATA", "read-only", "passed",
    "Đọc được Payment Intent QR có chữ ký.", ["qr.intent"],
  )];
  const paymentIntents = state.paymentIntents ?? [];
  const paymentIntent = paymentIntents.find((candidate) => candidate.id === qr.intentId);
  const caseRecord = paymentIntent && (state.cases ?? []).find((candidate) => candidate.id === paymentIntent.caseId);
  const reasons = [];
  if (!paymentIntent) reasons.push("INTENT_NOT_FOUND");
  if (paymentIntent && !caseRecord) reasons.push("CASE_NOT_FOUND");
  const signatureValid = Boolean(paymentIntent && (await validIntentSignature(paymentIntent, qr.signature, env)));
  if (paymentIntent && !signatureValid) reasons.push("INTENT_SIGNATURE_INVALID");
  if (paymentIntent?.status === "held") reasons.push("INTENT_HELD");
  else if (paymentIntent && paymentIntent.status !== "active") reasons.push("INTENT_NOT_ACTIVE");
  if (caseRecord?.status === "reviewed") reasons.push("CASE_REVIEWED_KEEP_HOLD");
  if (paymentIntent && paymentIntent.expiresAt <= now) reasons.push("INTENT_EXPIRED");
  if (!intent.invoice) reasons.push("INVOICE_REQUIRED");
  if (paymentIntent && intent.invoice && (
    paymentIntent.merchantId !== intent.shop.id
    || paymentIntent.recipient !== intent.shop.payee
    || paymentIntent.order !== intent.invoice.code
    || paymentIntent.amount !== intent.invoice.amount
    || paymentIntent.currency !== "704"
  )) reasons.push("INTENT_MISMATCH");

  const intentStatus = reasons.length ? "blocked" : "passed";
  const intentSummary = reasons.length
    ? "Payment Intent chưa đủ căn cứ để xác minh: " + reasons.join(", ") + "."
    : "Merchant, người nhận, hóa đơn và số tiền đều khớp Payment Intent.";
  agentRun.push(agentRunEntry(
    "Payment Intent Agent", "TRUST REGISTRY", "read-only", intentStatus, intentSummary,
    ["invoice", "merchant.profile", "payment-intent:" + qr.intentId],
  ));

  const decision = reasons.length ? "HOLD" : "ALLOW";
  const policy = policyResult(decision, reasons);
  agentRun.push(agentRunEntry(
    "Policy Guardian", "POLICY RULE", "can-hold-never-release", decision === "ALLOW" ? "passed" : "held",
    decision === "ALLOW" ? "Cho phép tạo bản xem trước; khách vẫn là người xác nhận." : "Tạm dừng an toàn; AI không thể tự giải phóng giao dịch.",
    reasons.map((reason) => "rule:" + reason),
  ));
  addTrace(trace, "payment_intent", "Kiểm chứng Payment Intent", intentSummary);
  addTrace(trace, "policy_guardian", "Policy Guardian", decision === "ALLOW"
    ? "ALLOW: đủ căn cứ để tạo bản xem trước, chưa có tiền nào được chuyển."
    : "HOLD: không tạo bản xem trước; cần xác minh hoặc hành động của con người.");
  if (caseRecord) {
    const reviewedHold = caseRecord.status === "reviewed";
    const alreadySettled = caseRecord.status === "settled";
    if (reasons.includes("INTENT_MISMATCH") && intent.invoice?.code && intent.invoice.code !== caseRecord.order) {
      caseRecord.attemptedOrder = intent.invoice.code;
    }
    if (alreadySettled) {
      addCaseEvent(caseRecord, "SETTLED_INTENT_REPLAY_BLOCKED", "Payment Orchestrator",
        "Payment Intent đã hoàn tất trước đó; không mở lại bản xem trước và giữ nguyên trạng thái đã settlement.", now);
    } else {
      caseRecord.policy = policy;
      caseRecord.agentRun = agentRun;
      if (reviewedHold) {
        addCaseEvent(caseRecord, "POST_REVIEW_RETRY_BLOCKED", "Payment Orchestrator",
          "Payment Intent vẫn bị giữ theo quyết định TrustOps; không tạo bản xem trước mới.", now);
      } else {
        caseRecord.status = decision === "ALLOW" ? "allowed" : "held";
        addCaseEvent(
          caseRecord, decision === "ALLOW" ? "PAYMENT_INTENT_ALLOWED" : "PAYMENT_INTENT_HELD",
          "Payment Orchestrator", decision === "ALLOW"
            ? "Các specialist agents đồng thuận cho phép tạo bản xem trước."
            : "Policy Guardian giữ giao dịch trước khi tiền có thể đi.", now,
        );
      }
    }
  }

  const fields = [
    field(
      "Payment Intent",
      intent.invoice ? "Hóa đơn " + intent.invoice.code : "Cần hóa đơn",
      paymentIntent ? "Hóa đơn " + paymentIntent.order : "Không tìm thấy",
      paymentIntent && intent.invoice
        ? (paymentIntent.order === intent.invoice.code ? "match" : "mismatch")
        : "pending",
    ),
  ];
  if (paymentIntent) {
    fields.push(field("Chữ ký QR", "Chữ ký HMAC hợp lệ", signatureValid ? "Hợp lệ" : "Không hợp lệ", signatureValid ? "match" : "mismatch"));
  }
  if (paymentIntent && intent.invoice) {
    fields.push(
      field("Người nhận", mask(intent.shop.payee), mask(paymentIntent.recipient), paymentIntent.recipient === intent.shop.payee ? "match" : "mismatch"),
      field("Số tiền", money(intent.invoice.amount), money(paymentIntent.amount), paymentIntent.amount === intent.invoice.amount ? "match" : "mismatch"),
    );
  }
  if (decision !== "ALLOW") {
    return {
      ...context,
      status: "needs_review",
      message: "Tạm dừng an toàn: " + (reasons.length ? reasons.join(", ") : "chưa đủ căn cứ"),
      fields,
      policy,
      agentRun,
      case: caseRecord ? publicCase(caseRecord) : null,
      trace,
    };
  }

  const draft = createPreview(state, intent.shop, intent.invoice, intent.invoice.amount, now, paymentIntent.id);
  addTrace(trace, "create_preview", "Soạn bản xác nhận", "Gắn " + money(draft.amount) + " với Payment Intent " + paymentIntent.id.slice(0, 8) + ".");
  return {
    ...context,
    status: "match",
    message: "Payment Intent đã được xác minh. Bạn có thể kiểm tra lại và xác nhận.",
    fields,
    policy,
    agentRun,
    case: publicCase(caseRecord),
    preview: { ...draft, merchant: intent.shop.name, recipient: mask(draft.recipient) },
    trace,
  };
}

async function checkQr(state, input, now, locationChoice, env) {
  const trace = [];
  if (externalScan(input.qr)) {
    const { paymentQr, problem } = parseQr(input.qr);
    addTrace(trace, "parse_qr", "Đọc QR", problem ?? paymentQr.format);
    const result = { status: "needs_review", fields: [], trace, paymentQr,
      message: problem ?? "Đã đọc dữ liệu trong QR. Hãy đối chiếu người nhận trong ứng dụng ngân hàng hoặc MoMo." };
    if (paymentQr?.amount !== undefined) {
      const code = normalizeOrder(input.order);
      const invoice = state.invoices.find((item) => item.code === code);
      if (invoice) {
        const matches = paymentQr.currency === "704" && Number(paymentQr.amount) === invoice.amount;
        const observed = paymentQr.currency === "704" && Number.isFinite(Number(paymentQr.amount))
          ? money(Number(paymentQr.amount))
          : paymentQr.amount + " (" + paymentQr.currency + ")";
        result.fields.push(field("Số tiền", money(invoice.amount), observed, matches ? "match" : "mismatch"));
        if (invoice.status !== "open") {
          result.fields.push(field("Trạng thái hóa đơn", "Chờ thanh toán", "Đã thanh toán trước đó", "mismatch"));
          addTrace(trace, "compare_evidence", "Đối chiếu với hóa đơn thu ngân",
            `Hóa đơn ${invoice.code} đã được ghi nhận thanh toán trước đó.`);
          result.status = "mismatch";
          result.message = `Hóa đơn ${invoice.code} đã được thanh toán trước đó. Không cần thanh toán lại.`;
          return result;
        }
        addTrace(trace, "compare_evidence", "Đối chiếu với hóa đơn thu ngân", matches
          ? `Số tiền trong QR khớp hóa đơn ${invoice.code}.`
          : `Phát hiện lệch số tiền: QR ghi ${observed}, hóa đơn ${invoice.code} là ${money(invoice.amount)}.`);
        if (!matches) {
          result.status = "mismatch";
          result.message = "Số tiền hoặc tiền tệ trong QR khác hóa đơn mô phỏng đã chọn.";
          return result;
        }
      }
    }
    if (!problem) {
      addTrace(trace, "request_review", "Chờ xác minh người nhận",
        "Hồ sơ demo chưa liên kết tài khoản ngân hàng hoặc ví MoMo thật nên agent không tạo bản xem trước.");
    }
    return result;
  }
  const intent = resolveIntent(state, input, trace, locationChoice);
  const context = suggestion(state, intent, input, trace);
  if (!intent.shop) return context;

  const qrInput = input.qr?.kind === "registered"
    ? { payload: demoPayload({ payee: intent.shop.payee }) }
    : input.qr;
  const qr = parseQr(qrInput);
  addTrace(trace, "parse_qr", "Đọc và kiểm tra QR", qr.problem || (qr.kind === "TRUSTFLOW"
    ? "Đọc được Payment Intent QR có chữ ký."
    : qr.kind === "STATIC" ? "Đọc được QR tĩnh, CRC hợp lệ." : "Đọc được QR hóa đơn, CRC hợp lệ."));
  if (qr.problem) {
    return { ...context, status: "needs_review", message: qr.problem, fields: [], trace };
  }
  if (qr.kind === "TRUSTFLOW") return checkPaymentIntent(state, context, intent, qr, trace, now, env);

  const expectedPayee = intent.shop.payee;
  const fields = [
    field("Người nhận", mask(expectedPayee), mask(qr.recipient), expectedPayee === qr.recipient ? "match" : "mismatch"),
  ];
  const qrIsInvoice = qr.kind === "INVOICE";
  if (intent.invoice) {
    if (qrIsInvoice) {
      fields.push(field("Mã đơn", intent.invoice.code, qr.order, qr.order === intent.invoice.code ? "match" : "mismatch"));
      fields.push(field("Số tiền", money(intent.invoice.amount), money(qr.amount), qr.amount === intent.invoice.amount ? "match" : "mismatch"));
    } else {
      fields.push(field("Số tiền", money(intent.invoice.amount) + " · Hóa đơn", "QR tĩnh", "info"));
    }
  } else if (qrIsInvoice) {
    fields.push(field("Mã đơn", "Chờ mã trên phiếu", qr.order, "pending"));
    fields.push(field("Số tiền", "Chờ tra hóa đơn", money(qr.amount), "pending"));
  } else if (input.amount !== undefined && input.amount !== null && input.amount !== "") {
    fields.push(field("Số tiền khách nhập", money(amountValue(input.amount)), "QR tĩnh", "info"));
  }

  const mismatch = fields.filter((value) => value.status === "mismatch");
  addTrace(trace, "compare_evidence", "Đối chiếu với hồ sơ thu ngân", mismatch.length ? "Phát hiện lệch " + mismatch.map(({ label }) => label.toLowerCase()).join(", ") + "." : "Các trường có căn cứ đối chiếu đã khớp.");
  if (mismatch.length) {
    return { ...context, status: "mismatch", message: "Kiểm tra lại " + mismatch.map(({ label }) => label.toLowerCase()).join(" và ") + " với thu ngân.", fields, trace };
  }
  if (!intent.invoice && qrIsInvoice) {
    const message = "Nhập mã in trên phiếu để agent lấy hóa đơn từ thu ngân.";
    addTrace(trace, "request_context", "Yêu cầu mã trên phiếu", message);
    return { ...context, status: "needs_review", message, fields, trace };
  }
  if (!intent.invoice && (input.amount === undefined || input.amount === null || input.amount === "")) {
    const message = "Chọn một mức từng trả hoặc nhập số tiền của lần mua này.";
    addTrace(trace, "request_amount", "Yêu cầu chọn số tiền", message);
    return { ...context, status: "needs_review", message, fields, trace };
  }

  const amount = intent.invoice?.amount ?? amountValue(input.amount);
  const draft = createPreview(state, intent.shop, intent.invoice, amount, now);
  addTrace(trace, "create_preview", "Soạn bản xác nhận", "Gắn " + money(amount) + " với " + intent.shop.name + " và chờ khách duyệt.");
  return {
    ...context, status: "match", message: "Bạn có thể kiểm tra lại thông tin và xác nhận.",
    fields, preview: { ...draft, merchant: intent.shop.name, recipient: mask(draft.recipient) }, trace,
  };
}

function confirm(state, input, now) {
  if (input.confirmed !== true || typeof input.draft !== "string" || !SESSION_ID.test(input.draft)) {
    throw new RequestError("Hãy xác nhận từ bản xem trước của giao dịch.");
  }
  const existing = state.ledger.find((item) => item.draftId === input.draft);
  if (existing) {
    return { receipt: existing, replayed: true, trace: [{ tool: "record_once", title: "Trả lại giao dịch đã ghi", message: "Bản xác nhận đã được xử lý trước đó." }] };
  }
  const draft = state.draft;
  if (!draft || draft.id !== input.draft || draft.expiresAt <= now) {
    throw new RequestError("Bản xem trước đã thay đổi hoặc hết hạn. Hãy kiểm tra lại QR.", 409);
  }
  const shop = shopById(draft.merchantId);
  const invoice = draft.order ? state.invoices.find((item) => item.code === draft.order) : null;
  const paymentIntent = draft.intentId ? (state.paymentIntents ?? []).find((item) => item.id === draft.intentId) : null;
  const caseRecord = paymentIntent && (state.cases ?? []).find((item) => item.id === paymentIntent.caseId);
  if (shop?.payee !== draft.recipient || (draft.order && (!invoice || invoice.status !== "open" || invoice.shop !== shop.id || invoice.amount !== draft.amount))) {
    throw new RequestError("Thông tin thu ngân đã thay đổi. Hãy kiểm tra lại giao dịch.", 409);
  }
  if (draft.intentId && (!paymentIntent || !caseRecord || paymentIntent.status !== "active" || paymentIntent.expiresAt <= now)) {
    throw new RequestError("Payment Intent đã hết hạn hoặc đã được dùng. Hãy quét lại QR.", 409);
  }
  if (state.ledger.length >= 100) {
    throw new RequestError("Sổ demo đã đầy. Mở phiên demo mới để tiếp tục.", 409);
  }
  const receipt = {
    id: "DQ-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    draftId: draft.id,
    merchant: shop.name,
    merchantId: shop.id,
    recipient: mask(draft.recipient),
    amount: draft.amount,
    order: draft.order,
    intentId: draft.intentId ?? null,
    caseId: caseRecord?.id ?? null,
    createdAt: new Date(now).toISOString(),
  };
  if (invoice) invoice.status = "paid";
  if (paymentIntent) paymentIntent.status = "consumed";
  if (caseRecord) {
    caseRecord.status = "settled";
    addCaseEvent(caseRecord, "SETTLEMENT_CONFIRMED", "Merchant Trust Terminal",
      "Settlement event đã được ghi; merchant có thể hoàn tất đơn mô phỏng.", now);
  }
  state.ledger.unshift(receipt);
  state.draft = null;
  return { receipt, replayed: false, trace: [{ tool: "record_once", title: "Ghi giao dịch mô phỏng", message: "Đã ghi " + receipt.id + " với số tiền " + money(receipt.amount) + "." }] };
}

function sampleQr(state, params) {
  const kind = params.get("kind");
  if (kind === "unsupported") return { payload: "https://example.invalid/qr-demo", title: "QR liên kết minh họa" };
  if (kind === "registered") {
    const shop = shopById(params.get("merchant"));
    if (!shop) throw new RequestError("Chọn quầy để lấy mã đã đăng ký.");
    return { payload: demoPayload({ payee: shop.payee }), title: "QR của " + shop.name };
  }
  if (!["invoice", "wrong-payee", "wrong-amount", "bad-crc"].includes(kind)) {
    throw new RequestError("Không tìm thấy loại mã QR mẫu này.");
  }
  const code = normalizeOrder(params.get("order"));
  const invoice = state.invoices.find((item) => item.code === code);
  if (!invoice) throw new RequestError("Nhập mã đơn hợp lệ để lấy QR mẫu.");
  const shop = shopById(invoice.shop);
  const payee = kind === "wrong-payee" ? "DEMO-PAYEE-9007" : shop.payee;
  const amount = kind === "wrong-amount" ? (invoice.amount === 35000 ? 49000 : 35000) : invoice.amount;
  const payload = demoPayload({ payee, amount, order: code });
  if (kind === "bad-crc") {
    return { payload: payload.slice(0, -1) + (payload.endsWith("A") ? "B" : "A"), title: "QR lỗi CRC mẫu" };
  }
  const title = { invoice: "QR hóa đơn " + code, "wrong-payee": "QR lệch người nhận mẫu", "wrong-amount": "QR lệch số tiền mẫu" }[kind];
  return { payload, title };
}

async function issuePaymentIntent(state, input, now, env, { allowSupersedeHeld = false, parentCaseId = null } = {}) {
  const code = normalizeOrder(input.order);
  if (!code) throw new RequestError("Nhập mã hóa đơn để phát hành Payment Intent.");
  const invoice = state.invoices.find((item) => item.code === code);
  if (!invoice || invoice.status !== "open") {
    throw new RequestError(invoice
      ? `Hóa đơn ${code} đã được thanh toán trong phiên này. Bấm Phiên demo mới để chạy lại kịch bản.`
      : `Không tìm thấy hóa đơn ${code}.`, 409);
  }
  const shop = shopById(invoice.shop);
  if (!shop) throw new RequestError("Không tìm thấy hồ sơ quầy.", 409);
  const intents = state.paymentIntents ?? (state.paymentIntents = []);
  const cases = state.cases ?? (state.cases = []);
  const blockingStatuses = allowSupersedeHeld ? ["active"] : ["active", "held"];
  const active = intents.find((item) => item.order === invoice.code && blockingStatuses.includes(item.status) && item.expiresAt > now);
  if (active) {
    throw new RequestError("Payment Intent đang còn hiệu lực cho hóa đơn này. Hãy dùng QR đã phát hành.", 409);
  }
  if (intents.length >= 100) throw new RequestError("Phiên demo đã có 100 Payment Intent.", 409);
  if (cases.length >= 100) throw new RequestError("Phiên demo đã có 100 case TrustFlow.", 409);
  const intent = {
    id: crypto.randomUUID(),
    merchantId: shop.id,
    recipient: shop.payee,
    amount: invoice.amount,
    currency: "704",
    order: invoice.code,
    issuedAt: now,
    expiresAt: now + TRUSTFLOW_TTL,
    nonce: crypto.randomUUID(),
    status: "active",
  };
  const caseRecord = {
    id: "TF-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    intentId: intent.id,
    merchantId: shop.id,
    order: invoice.code,
    status: "issued",
    policy: null,
    agentRun: [],
    events: [],
    remediation: null,
    createdAt: now,
    updatedAt: now,
  };
  intent.caseId = caseRecord.id;
  intent.signature = await signIntent(intent, env);
  intents.push(intent);
  addCaseEvent(caseRecord, "INTENT_ISSUED", parentCaseId ? "TrustOps remediation (user confirmed)" : "Merchant Trust Terminal",
    parentCaseId
      ? `Phát hành Payment Intent mới cho hóa đơn ${invoice.code} sau khi người dùng xác nhận thay thế mã lỗi từ ${parentCaseId}.`
      : "Merchant phát hành Payment Intent có hạn dùng cho hóa đơn " + invoice.code + ".", now);
  cases.unshift(caseRecord);
  return {
    intent: publicIntent(intent),
    case: publicCase(caseRecord),
    payload: [TRUSTFLOW_PREFIX, intent.id, intent.signature].join("|"),
    title: "Payment Intent " + invoice.code,
  };
}

function adviseHeldCase(state, input, now, geminiOutcome) {
  if (!TRUSTFLOW_CASE_ID.test(input.caseId ?? "")) {
    throw new RequestError("Mã case TrustFlow chưa hợp lệ.");
  }
  const record = (state.cases ?? []).find((item) => item.id === input.caseId);
  if (!record) throw new RequestError("Không tìm thấy case TrustFlow.", 404);
  if (!["held", "reviewed"].includes(record.status) && record.policy?.decision !== "HOLD") {
    throw new RequestError("Chỉ case đang tạm giữ hoặc cần rà soát mới cần đề xuất xử lý lỗi.", 409);
  }
  const options = allowedRemediationOptions(state, record, now);
  const baseAdvice = geminiOutcome?.advice
    ? { ...geminiOutcome.advice, options }
    : localRemediationAdvice(state, record, options, geminiOutcome?.mode === "gemini_unavailable");
  if (!options.some((item) => item.id === baseAdvice.recommendedAction)) {
    baseAdvice.recommendedAction = options[0]?.id ?? "keep_hold";
  }
  const previousResolution = record.remediation?.resolution ?? null;
  const previousSource = record.remediation?.source ?? null;
  record.remediation = {
    ...baseAdvice,
    generatedAt: now,
    resolution: previousResolution,
  };
  if (previousSource !== baseAdvice.source) {
    const actor = baseAdvice.source === "gemini" ? "TrustOps AI Advisor (Gemini)" : "TrustOps AI Advisor (Local)";
    addCaseEvent(
      record, "AI_REMEDIATION_PROPOSED", actor,
      `Đề xuất hướng xử lý (chỉ tư vấn, chờ người dùng xác nhận): ${baseAdvice.proposedFix}`, now,
    );
  }
  return { case: publicCase(record), remediation: record.remediation };
}

async function remediateHeldCase(state, input, now, env) {
  if (!TRUSTFLOW_CASE_ID.test(input.caseId ?? "")) {
    throw new RequestError("Mã case TrustFlow chưa hợp lệ.");
  }
  const action = input.action;
  if (!["keep_hold", "reissue_intent", "recheck_slip"].includes(action)) {
    throw new RequestError("Phương án xử lý không hợp lệ. Không tác nhân nào được phép tự giải phóng giao dịch.");
  }
  const record = (state.cases ?? []).find((item) => item.id === input.caseId);
  if (!record) throw new RequestError("Không tìm thấy case TrustFlow.", 404);
  if (!["held", "reviewed"].includes(record.status) && record.policy?.decision !== "HOLD") {
    throw new RequestError("Chỉ case đang tạm giữ hoặc đã rà soát mới có thể xác nhận xử lý.", 409);
  }
  const note = typeof input.note === "string"
    ? input.note.replace(/\s+/g, " ").trim().slice(0, 200)
    : "";
  const intent = (state.paymentIntents ?? []).find((item) => item.id === record.intentId);
  if (intent && intent.status === "active") intent.status = "held";
  const wasHeld = record.status === "held";
  record.status = "reviewed";

  if (!record.remediation) {
    const options = allowedRemediationOptions(state, record, now);
    record.remediation = { ...localRemediationAdvice(state, record, options, false), generatedAt: now, resolution: null };
  }

  let newIntent = null;
  let openCheckoutOrder = null;
  let label = "Giữ nguyên Safety Hold";

  if (action === "keep_hold") {
    label = "Giữ nguyên Safety Hold & kết thúc rà soát";
    addCaseEvent(
      record, wasHeld ? "HOLD_REVIEWED" : "REMEDIATION_CONFIRMED", "TrustOps reviewer",
      "Người dùng xác nhận giữ Safety Hold; không có giao dịch nào được giải phóng." + (note ? ` Ghi chú: ${note}` : ""), now,
    );
  } else if (action === "recheck_slip") {
    const slipOrder = record.attemptedOrder || record.order;
    label = `Yêu cầu khách kiểm tra lại mã trên phiếu (${slipOrder})`;
    openCheckoutOrder = slipOrder;
    if (wasHeld) {
      addCaseEvent(record, "HOLD_REVIEWED", "TrustOps reviewer",
        "Giữ Safety Hold cho mã QR hiện tại trước khi hướng dẫn khách đối chiếu lại phiếu.", now);
    }
    addCaseEvent(
      record, "REMEDIATION_CONFIRMED", "TrustOps reviewer",
      `Người dùng xác nhận phương án hướng dẫn khách kiểm tra lại mã đơn trên phiếu (${slipOrder}).` + (note ? ` Ghi chú: ${note}` : ""), now,
    );
  } else if (action === "reissue_intent") {
    label = `Khóa mã lỗi & phát hành Payment Intent mới cho ${record.order}`;
    if (record.remediation?.resolution?.action === "reissue_intent") {
      throw new RequestError("Case này đã phát hành Payment Intent thay thế trước đó.", 409);
    }
    if (wasHeld) {
      addCaseEvent(record, "HOLD_REVIEWED", "TrustOps reviewer",
        "Giữ khóa vĩnh viễn mã QR lỗi theo xác nhận của người dùng trước khi cấp mã mới.", now);
    }
    newIntent = await issuePaymentIntent(
      state, { order: record.order }, now, env,
      { allowSupersedeHeld: true, parentCaseId: record.id },
    );
    addCaseEvent(
      record, "REMEDIATION_REISSUED", "TrustOps reviewer",
      `Người dùng xác nhận phát hành Payment Intent mới (${newIntent.case.id}) cho hóa đơn ${record.order}; mã QR cũ vẫn bị khóa.` + (note ? ` Ghi chú: ${note}` : ""), now,
    );
  }

  record.remediation = {
    ...record.remediation,
    options: allowedRemediationOptions(state, record, now),
    resolution: {
      action,
      label,
      note: note || null,
      resolvedAt: now,
      newCaseId: newIntent?.case?.id ?? null,
      newIntentId: newIntent?.intent?.id ?? null,
    },
  };
  return {
    case: publicCase(record),
    remediation: record.remediation,
    newIntent,
    openCheckoutOrder,
  };
}

function reviewHeldCase(state, input, now) {
  if (!TRUSTFLOW_CASE_ID.test(input.caseId ?? "") || input.decision !== "keep_hold") {
    throw new RequestError("Quyết định TrustOps chưa hợp lệ.");
  }
  const record = (state.cases ?? []).find((item) => item.id === input.caseId);
  if (!record) throw new RequestError("Không tìm thấy case TrustFlow.", 404);
  if (record.status !== "held") {
    throw new RequestError("Chỉ case đang hold mới có thể được TrustOps duyệt.", 409);
  }
  const intent = (state.paymentIntents ?? []).find((item) => item.id === record.intentId);
  if (intent?.status === "active") intent.status = "held";
  record.status = "reviewed";
  addCaseEvent(record, "HOLD_REVIEWED", "TrustOps reviewer",
    "Người duyệt giữ Safety Hold. Không có giao dịch nào được giải phóng.", now);
  return { case: publicCase(record) };
}

export function memoryStore() {
  const sessions = new Map();
  return {
    async read(id) {
      const row = sessions.get(id);
      return row ? { revision: row.revision, state: structuredClone(row.state) } : { revision: 0, state: freshSession() };
    },
    async write(id, revision, state) {
      if ((sessions.get(id)?.revision ?? 0) !== revision) return false;
      const time = Date.now();
      if (sessions.size > 1000) {
        for (const [session, row] of sessions) {
          if (time - row.updatedAt > SESSION_TTL * 1000) sessions.delete(session);
        }
        if (sessions.size > 1000 && !sessions.has(id)) throw new RequestError("Máy chủ demo đang bận.", 503);
      }
      sessions.set(id, { revision: revision + 1, state: structuredClone(state), updatedAt: time });
      return true;
    },
  };
}

function d1Store(db) {
  if (!db) throw new RequestError("Kho dữ liệu demo chưa sẵn sàng.", 503);
  return {
    async read(id) {
      const row = await db.prepare("SELECT revision, body FROM demo_sessions WHERE id = ?").bind(id).first();
      return row ? { revision: row.revision, state: JSON.parse(row.body) } : { revision: 0, state: freshSession() };
    },
    async write(id, revision, state) {
      const body = JSON.stringify(state);
      const result = revision === 0
        ? await db.prepare("INSERT OR IGNORE INTO demo_sessions (id, revision, body) VALUES (?, 1, ?)").bind(id, body).run()
        : await db.prepare("UPDATE demo_sessions SET body = ?, revision = revision + 1 WHERE id = ? AND revision = ?").bind(body, id, revision).run();
      return result.meta.changes === 1;
    },
  };
}

async function transact(store, session, update) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { revision, state } = await store.read(session);
    const result = await update(state);
    if (await store.write(session, revision, state)) return result;
  }
  throw new RequestError("Có thao tác đồng thời. Thử lại sau khi thao tác đó hoàn tất.", 409);
}

async function bodyJson(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new RequestError("Yêu cầu cần dùng JSON.", 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError("Thiếu nội dung yêu cầu.");
  const decode = new TextDecoder();
  let raw = "";
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      throw new RequestError("Yêu cầu vượt quá kích thước cho phép.", 413);
    }
    raw += decode.decode(value, { stream: true });
  }
  try {
    const parsed = JSON.parse(raw + decode.decode());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("expected object");
    return parsed;
  } catch {
    throw new RequestError("Yêu cầu JSON chưa hợp lệ.");
  }
}

const responseHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self' https://chatgpt.com; object-src 'none'; base-uri 'none'; form-action 'self'",
  "Cache-Control": "no-store",
};

function json(data, status = 200, cookie = null) {
  const headers = { ...responseHeaders, "Content-Type": "application/json; charset=utf-8" };
  if (cookie) headers["Set-Cookie"] = cookie;
  return new Response(JSON.stringify(data), { status, headers });
}

function sessionCookie(id, url) {
  return COOKIE + "=" + id + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_TTL + (url.protocol === "https:" ? "; Secure" : "");
}

function sessionFrom(request) {
  return request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
}

function sessionOverview(state, env = {}) {
  return {
    merchants: shops.map(publicShop),
    locations: locations.map(({ id, name, accuracy }) => ({ id, name, accuracy })),
    scenarios,
    geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
    historyCleared: state.historyCleared,
    receipts: state.ledger,
    invoices: state.invoices.map(publicInvoice),
    paymentIntents: (state.paymentIntents ?? []).map(publicIntent),
    cases: (state.cases ?? []).map(publicCase),
  };
}

export async function handle(request, store, assets, env = {}) {
  const url = new URL(request.url);
  const route = url.pathname;
  if (!route.startsWith("/api/")) {
    const asset = assets[route === "/" ? "/index.html" : route];
    if (!asset || !["GET", "HEAD"].includes(request.method)) return new Response("Not found", { status: 404, headers: responseHeaders });
    return new Response(request.method === "HEAD" ? null : asset.body, { headers: { ...responseHeaders, "Content-Type": asset.type } });
  }

  try {
    let session = sessionFrom(request);
    let cookie = null;
    if (!SESSION_ID.test(session || "") || (request.method === "POST" && route === "/api/session/new")) {
      session = crypto.randomUUID();
      cookie = sessionCookie(session, url);
    }
    if (request.method === "GET") {
      const { state } = await store.read(session);
      if (route === "/api/bootstrap") return json(sessionOverview(state, env), 200, cookie);
      if (route === "/api/qr") return json(sampleQr(state, url.searchParams), 200, cookie);
      throw new RequestError("Không tìm thấy API này.", 404);
    }
    if (request.method !== "POST") throw new RequestError("Phương thức không được hỗ trợ.", 405);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin && request.headers.get("sec-fetch-site") !== "same-origin") throw new RequestError("Yêu cầu cần đến từ trang demo.", 403);
    const input = await bodyJson(request);
    if (route === "/api/session/new") return json(sessionOverview(freshSession(), env), 200, cookie);
    const now = Date.now();
    const locationChoice = route === "/api/agent/suggest" || (route === "/api/agent/check" && !externalScan(input.qr))
      ? await geminiLocationChoice(input, env) : null;
    const amountChoice = route === "/api/agent/suggest"
      ? await geminiAmountChoice((await store.read(session)).state, input, locationChoice, env)
      : null;
    const remediationOutcome = route === "/api/ops/cases/advise"
      ? await geminiRemediationAdvice((await store.read(session)).state, input, now, env)
      : null;
    const checkoutFixOutcome = route === "/api/agent/advise-fix"
      ? await geminiCheckoutFixAdvice((await store.read(session)).state, input, env)
      : null;

    const result = await transact(store, session, async (state) => {
      switch (route) {
        case "/api/agent/suggest": {
          const trace = [];
          const choice = resolveIntent(state, input, trace, locationChoice);
          state.draft = null;
          return suggestion(state, choice, input, trace, amountChoice);
        }
        case "/api/agent/check":
          state.draft = null;
          return checkQr(state, input, now, locationChoice, env);
        case "/api/agent/advise-fix": {
          const options = checkoutFixOutcome?.options ?? allowedCheckoutFixOptions(state, input);
          const advice = checkoutFixOutcome?.advice
            ? { ...checkoutFixOutcome.advice, options }
            : localCheckoutFixAdvice(state, input, options, checkoutFixOutcome?.mode === "gemini_unavailable");
          if (!options.some((item) => item.id === advice.recommendedAction)) {
            advice.recommendedAction = options[0]?.id ?? "edit_payment";
          }
          return { advice };
        }
        case "/api/agent/confirm":
          return confirm(state, input, now);
        case "/api/cashier/invoices": {
          const shop = shopById(input.merchant);
          if (!shop) throw new RequestError("Chọn quầy trước khi tạo hóa đơn.");
          if (state.invoices.length >= 100) throw new RequestError("Phiên demo đã có 100 hóa đơn.", 409);
          const amount = amountValue(input.amount);
          const code = "D-" + crypto.randomUUID().slice(0, 8).toUpperCase();
          const invoice = { code, shop: shop.id, amount, status: "open" };
          state.invoices.push(invoice);
          return { invoice: publicInvoice(invoice), payload: demoPayload({ payee: shop.payee, amount, order: code }) };
        }
        case "/api/cashier/intents":
          return issuePaymentIntent(state, input, now, env);
        case "/api/ops/cases/decision":
          return reviewHeldCase(state, input, now);
        case "/api/ops/cases/advise":
          return adviseHeldCase(state, input, now, remediationOutcome);
        case "/api/ops/cases/remediate":
          return remediateHeldCase(state, input, now, env);
        case "/api/privacy/history":
          state.historyCleared = true;
          state.draft = null;
          return { historyCleared: true };
        default:
          throw new RequestError("Không tìm thấy API này.", 404);
      }
    });
    return json(result, 200, cookie);
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    console.error("Demo request failed", error?.name);
    return json({ error: "Có lỗi khi xử lý giao dịch mô phỏng. Hãy thử lại." }, 500);
  }
}

export default {
  fetch(request, env) {
    if (!env.DB && new URL(request.url).pathname.startsWith("/api/")) {
      return json({ error: "Kho dữ liệu demo chưa sẵn sàng." }, 503);
    }
    return handle(request, env.DB ? d1Store(env.DB) : null, SITE_ASSETS, env);
  },
};
