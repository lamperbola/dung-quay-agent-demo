import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { loadAssets } from "./assets.mjs";

const output = new URL("../dist/", import.meta.url);
const server = new URL("server/", output);
const metadata = new URL(".openai/", output);
const manifest = new URL("../.openai/hosting.json", import.meta.url);

const [assets, worker] = await Promise.all([
  loadAssets(),
  readFile(new URL("../server/worker.mjs", import.meta.url), "utf8"),
]);
await Promise.all([mkdir(server, { recursive: true }), mkdir(metadata, { recursive: true })]);
await Promise.all([
  writeFile(new URL("index.js", server), "const SITE_ASSETS = " + JSON.stringify(assets) + ";\n" + worker),
  copyFile(manifest, new URL("hosting.json", metadata)),
]);
