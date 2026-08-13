import assert from "node:assert/strict";
import test from "node:test";
import { createPostHandler } from "../server/local-discord.js";

function response() { return { body: "", headers: new Map(), setHeader(name, value) { this.headers.set(name, value); }, end(body) { this.body = body; } }; }

test("post endpoint rejects cross-origin input before resolving a local webhook", async () => {
  let called = false;
  const handler = createPostHandler({ fetchImpl: async () => { called = true; }, settingsReader: async () => ({ webhooks: { Test: "https://discord.com/api/webhooks/123456/token" } }) });
  const res = response();
  await handler({ method: "POST", headers: { origin: "https://elsewhere.example", host: "127.0.0.1:5173", "content-type": "application/json" }, body: JSON.stringify({ destination: "Test", message: "Hello", images: [] }) }, res);
  assert.equal(res.statusCode, 403); assert.equal(called, false); assert.equal(res.body.includes("token"), false);
});

test("post endpoint resolves the named webhook only on the server and never returns it", async () => {
  let capturedUrl = "";
  const handler = createPostHandler({
    fetchImpl: async (url) => ({ ok: true, json: async () => ({ id: "message-id", attachments: [] }) }),
    settingsReader: async () => ({ webhooks: { Test: "https://discord.com/api/webhooks/123456/token" } }),
  });
  const res = response();
  await handler({ method: "POST", headers: { origin: "http://127.0.0.1:5173", host: "127.0.0.1:5173", "content-type": "application/json" }, body: JSON.stringify({ destination: "Test", message: "Hello", images: [] }) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.includes("token"), false);
  assert.equal(res.body.includes("webhook"), false);
});
