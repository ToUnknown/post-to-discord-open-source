import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applySettingsAction, createSettingsHandler, readSettings, settingsStatus, settingsTemporaryPath, writeSettings } from "../server/settings.js";

function response() { return { body: "", setHeader() {}, end(body) { this.body = body; } }; }

test("settings persist atomically with 0600 mode and never expose secrets in status", async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), "post-to-discord-")), "settings.json");
  const next = await applySettingsAction(await readSettings(file), { action: "addWebhook", name: "Test", webhookUrl: "https://discord.com/api/webhooks/123456/token" });
  next.openaiApiKey = "test-openai-key"; next.xBearerToken = "test-x-token";
  await writeSettings(next, file);
  const status = settingsStatus(await readSettings(file));
  assert.deepEqual(status, { ok: true, destinations: ["Test"], openaiConfigured: true, xBearerConfigured: true });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.match(await readFile(file, "utf8"), /test-openai-key/);
  assert.equal(JSON.stringify(status).includes("test-openai-key"), false);
  assert.equal(JSON.stringify(status).includes("discord.com"), false);
});

test("hidden settings files use a singly-prefixed ignored temporary name", () => {
  assert.equal(settingsTemporaryPath("/tmp/.local-settings.json", "test-id"), "/tmp/.local-settings.json.test-id.tmp");
});

test("blank update inputs preserve existing secrets unless explicitly removed", async () => {
  let settings = { version: 1, webhooks: {}, openaiApiKey: "saved", xBearerToken: "saved-x" };
  await assert.rejects(() => applySettingsAction(settings, { action: "replaceOpenAIKey", value: "" }));
  assert.equal(settings.openaiApiKey, "saved");
  settings = await applySettingsAction(settings, { action: "removeOpenAIKey" });
  assert.equal(settings.openaiApiKey, "");
});

test("queued concurrent setting mutations reread current state and continue after a failure", async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), "post-to-discord-")), "settings.json");
  const handler = createSettingsHandler({ file });
  const request = (body) => ({ method: "POST", headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" }, body: JSON.stringify(body) });
  const first = response(); const invalid = response(); const second = response();
  await Promise.all([
    handler(request({ action: "addWebhook", name: "First", webhookUrl: "https://discord.com/api/webhooks/123/first" }), first),
    handler(request({ action: "addWebhook", name: "First", webhookUrl: "invalid" }), invalid),
    handler(request({ action: "addWebhook", name: "Second", webhookUrl: "https://discord.com/api/webhooks/456/second" }), second),
  ]);
  assert.equal(JSON.parse(first.body).ok, true);
  assert.equal(JSON.parse(invalid.body).ok, false);
  assert.equal(JSON.parse(second.body).ok, true);
  assert.deepEqual(settingsStatus(await readSettings(file)).destinations, ["First", "Second"]);
});
