import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("exposes merchant-issued intents and an auditable TrustOps surface", () => {
  assert.match(app, /function paymentIntentCard\(/);
  assert.match(app, /function trustops\(/);
  assert.match(app, /const page = \{ checkout, cashier, trustops, ledger \}\[state\.page\]/);
  assert.match(app, /data-action="issue-intent"/);
  assert.match(app, /data-action="open-intent"/);
  assert.match(app, /data-action="review-case"/);
  assert.match(app, /receipt\.intentId \|\| state\.scenarioId === "replay"/);
  assert.match(app, /Policy Guardian/);
  assert.match(app, /Settlement event mô phỏng/);
  assert.match(app, /function agentDecision\(/);
  assert.match(app, /function agentPipeline\(/);
  assert.match(app, /function traceTone\(/);
  assert.match(app, /class="tool-badge"/);
  assert.match(app, /data-action="load-scenario-intent"/);
  assert.match(app, /tamperSignature/);
  assert.match(app, /function engineSwitch\(/);
  assert.match(app, /data-action="set-engine"/);
  assert.match(app, /class="suggested-amount"/);
  assert.match(app, /suggestion\.suggestedAmount/);
});
