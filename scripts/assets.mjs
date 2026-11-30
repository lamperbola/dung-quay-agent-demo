import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const require = createRequire(import.meta.url);
const js = "text/javascript; charset=utf-8";
const resources = {
  "/index.html": [new URL("../public/index.html", import.meta.url), "text/html; charset=utf-8"],
  "/styles.css": [new URL("../public/styles.css", import.meta.url), "text/css; charset=utf-8"],
  "/app.js": [new URL("../public/app.js", import.meta.url), js],
  "/vendor/jsqr.js": [require.resolve("jsqr"), js, require.resolve("jsqr/LICENSE")],
  "/vendor/qrcode.js": [require.resolve("qrcode-generator"), js],
};

export async function loadAssets() {
  const entries = await Promise.all(Object.entries(resources).map(async ([url, [file, type, license]]) => {
    const source = await readFile(file, "utf8");
    const copyright = license ? "/*\n" + await readFile(license, "utf8") + "\n*/\n" : "";
    return [url, { type, body: copyright + source }];
  }));
  return Object.fromEntries(entries);
}
