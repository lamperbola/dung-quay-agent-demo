import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { handle, memoryStore } from "../server/worker.mjs";
import { loadAssets } from "./assets.mjs";

const port = Number(process.env.PORT) || 8080;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const originSecret = (process.env.ORIGIN_VERIFY_SECRET || "").trim();
const originSecretBuf = originSecret ? Buffer.from(originSecret, "utf8") : null;
const publicHost = (process.env.PUBLIC_HOST || "").trim();
const assets = await loadAssets();
const store = memoryStore();

function hasValidOriginSecret(headers) {
  if (!originSecretBuf) return true;
  const raw = headers["x-origin-verify"];
  const value = (Array.isArray(raw) ? raw[0] : raw || "").trim();
  const candidate = Buffer.from(value, "utf8");
  return candidate.length === originSecretBuf.length && timingSafeEqual(candidate, originSecretBuf);
}

function requestProto(headers) {
  for (const key of ["cloudfront-forwarded-proto", "x-forwarded-proto"]) {
    const raw = headers[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const first = value?.split(",")[0]?.trim().toLowerCase();
    if (first === "https" || first === "http") return first;
  }
  return "http";
}

function requestHost(headers) {
  if (publicHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(publicHost)) return publicHost;
  const forwarded = headers["x-forwarded-host"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const candidate = (raw?.split(",")[0] ?? headers.host ?? "").trim();
  return /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(candidate) ? candidate : `127.0.0.1:${port}`;
}

const server = createServer(async (incoming, outgoing) => {
  try {
    if (incoming.url === "/health" && ["GET", "HEAD"].includes(incoming.method)) {
      outgoing.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      outgoing.end(incoming.method === "HEAD" ? undefined : JSON.stringify({ status: "ok" }));
      return;
    }
    if (!hasValidOriginSecret(incoming.headers)) {
      outgoing.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      outgoing.end("Forbidden");
      return;
    }
    if (!incoming.url?.startsWith("/")) {
      outgoing.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      outgoing.end("Invalid request");
      return;
    }
    const options = { method: incoming.method, headers: incoming.headers };
    if (!["GET", "HEAD"].includes(incoming.method)) {
      options.body = Readable.toWeb(incoming);
      options.duplex = "half";
    }
    const request = new Request(`${requestProto(incoming.headers)}://${requestHost(incoming.headers)}${incoming.url}`, options);
    const response = await handle(request, store, assets, process.env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch (error) {
    console.error("Server request error", error?.name, error?.message);
    if (!outgoing.headersSent) outgoing.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    outgoing.end("Internal server error");
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Đúng Quầy · Node.js · http://0.0.0.0:${port}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
