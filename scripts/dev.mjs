import { createServer } from "node:http";
import { Readable } from "node:stream";
import { handle, memoryStore } from "../server/worker.mjs";
import { loadAssets } from "./assets.mjs";

const flag = process.argv.indexOf("--port");
const port = flag < 0 ? 8787 : Number(process.argv[flag + 1]);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Choose a port from 1024 to 65535.");

const assets = await loadAssets();
const store = memoryStore();
const localHosts = new Set(["127.0.0.1:" + port, "localhost:" + port]);

const server = createServer(async (incoming, outgoing) => {
  try {
    if (!localHosts.has(incoming.headers.host) || !incoming.url?.startsWith("/")) {
      outgoing.writeHead(400);
      outgoing.end("Invalid local request");
      return;
    }
    const options = { method: incoming.method, headers: incoming.headers };
    if (!["GET", "HEAD"].includes(incoming.method)) {
      options.body = Readable.toWeb(incoming);
      options.duplex = "half";
    }
    const request = new Request("http://" + incoming.headers.host + incoming.url, options);
    const response = await handle(request, store, assets, process.env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch (error) {
    console.error("Local preview error", error?.name);
    outgoing.writeHead(500);
    outgoing.end("Local preview error");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log("Đúng Quầy · http://127.0.0.1:" + port);
});
