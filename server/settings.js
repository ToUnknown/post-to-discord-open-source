import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isSameOrigin, readJsonBody, sendJson } from "./http.js";

export const SETTINGS_FILE = path.resolve(process.cwd(), ".local-settings.json");
const MAX_SETTINGS_REQUEST_BYTES = 32 * 1024;
const MAX_DESTINATION_NAME_LENGTH = 80;
const DISCORD_WEBHOOK_HOSTS = new Set(["discord.com", "discordapp.com"]);
const DISCORD_WEBHOOK_PATH = /^\/api\/webhooks\/[^/]+\/[^/]+\/?$/;

function emptySettings() {
  return { version: 1, webhooks: {}, openaiApiKey: "", xBearerToken: "" };
}

function cleanName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > MAX_DESTINATION_NAME_LENGTH) throw new Error("Use a destination name of up to 80 characters.");
  return name;
}

export function normalizeDiscordWebhook(value) {
  try {
    const url = new URL(String(value));
    if (
      url.protocol !== "https:" ||
      !DISCORD_WEBHOOK_HOSTS.has(url.hostname.toLowerCase()) ||
      !DISCORD_WEBHOOK_PATH.test(url.pathname) ||
      url.username || url.password || url.port || url.hash
    ) throw new Error();
    url.hostname = "discord.com";
    return url.href;
  } catch {
    throw new Error("Use a valid Discord webhook URL.");
  }
}

function sanitizeSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptySettings();
  const webhooks = {};
  if (value.webhooks && typeof value.webhooks === "object" && !Array.isArray(value.webhooks)) {
    for (const [name, url] of Object.entries(value.webhooks)) {
      try { webhooks[cleanName(name)] = normalizeDiscordWebhook(url); } catch { /* Ignore invalid local entries. */ }
    }
  }
  return {
    version: 1,
    webhooks,
    openaiApiKey: typeof value.openaiApiKey === "string" ? value.openaiApiKey : "",
    xBearerToken: typeof value.xBearerToken === "string" ? value.xBearerToken : "",
  };
}

export async function readSettings(file = SETTINGS_FILE) {
  try { return sanitizeSettings(JSON.parse(await readFile(file, "utf8"))); }
  catch (error) {
    if (error?.code === "ENOENT") return emptySettings();
    throw new Error("Local settings could not be read.");
  }
}

export async function writeSettings(settings, file = SETTINGS_FILE) {
  const directory = path.dirname(file);
  const temporary = settingsTemporaryPath(file, randomUUID());
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, JSON.stringify(sanitizeSettings(settings)), { encoding: "utf8", mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, file);
    await chmod(file, 0o600);
  } finally {
    // A failed atomic rename leaves no settings file with a partial write.
    await import("node:fs/promises").then(({ unlink }) => unlink(temporary).catch(() => {}));
  }
}

export function settingsTemporaryPath(file, suffix) {
  const basename = path.basename(file);
  return path.join(path.dirname(file), `${basename.startsWith(".") ? "" : "."}${basename}.${suffix}.tmp`);
}

export function settingsStatus(settings) {
  return {
    ok: true,
    destinations: Object.keys(settings.webhooks).sort((a, b) => a.localeCompare(b)),
    openaiConfigured: Boolean(settings.openaiApiKey),
    xBearerConfigured: Boolean(settings.xBearerToken),
  };
}

export async function applySettingsAction(current, body) {
  const settings = sanitizeSettings(current);
  const action = body?.action;
  if (action === "addWebhook") {
    const name = cleanName(body.name);
    if (settings.webhooks[name]) throw new Error("That destination name is already in use.");
    settings.webhooks[name] = normalizeDiscordWebhook(body.webhookUrl);
  } else if (action === "renameWebhook") {
    const oldName = cleanName(body.oldName);
    const name = cleanName(body.name);
    if (!settings.webhooks[oldName]) throw new Error("That destination does not exist.");
    if (oldName !== name && settings.webhooks[name]) throw new Error("That destination name is already in use.");
    settings.webhooks[name] = settings.webhooks[oldName];
    delete settings.webhooks[oldName];
  } else if (action === "replaceWebhook") {
    const name = cleanName(body.name);
    if (!settings.webhooks[name]) throw new Error("That destination does not exist.");
    settings.webhooks[name] = normalizeDiscordWebhook(body.webhookUrl);
  } else if (action === "removeWebhook") {
    delete settings.webhooks[cleanName(body.name)];
  } else if (action === "replaceOpenAIKey") {
    if (typeof body.value !== "string" || !body.value.trim()) throw new Error("Enter an OpenAI API key.");
    settings.openaiApiKey = body.value.trim();
  } else if (action === "removeOpenAIKey") {
    settings.openaiApiKey = "";
  } else if (action === "replaceXBearerToken") {
    if (typeof body.value !== "string" || !body.value.trim()) throw new Error("Enter an X bearer token.");
    settings.xBearerToken = body.value.trim();
  } else if (action === "removeXBearerToken") {
    settings.xBearerToken = "";
  } else {
    throw new Error("Unknown settings action.");
  }
  return settings;
}

export function createSettingsHandler({ file = SETTINGS_FILE } = {}) {
  let mutationQueue = Promise.resolve();
  function enqueueMutation(task) {
    const run = mutationQueue.then(task, task);
    mutationQueue = run.catch(() => {});
    return run;
  }

  return async function handleSettings(request, response) {
    if (request.method === "GET") {
      try { sendJson(response, 200, settingsStatus(await readSettings(file))); }
      catch { sendJson(response, 503, { ok: false, error: "Local settings are unavailable." }); }
      return true;
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "GET, POST"); sendJson(response, 405, { ok: false, error: "Method not allowed." }); return true;
    }
    if (!isSameOrigin(request)) { sendJson(response, 403, { ok: false, error: "Request origin is not allowed." }); return true; }
    try {
      const body = await readJsonBody(request, MAX_SETTINGS_REQUEST_BYTES);
      const next = await enqueueMutation(async () => {
        const updated = await applySettingsAction(await readSettings(file), body);
        await writeSettings(updated, file);
        return updated;
      });
      sendJson(response, 200, settingsStatus(next));
    } catch (error) { sendJson(response, 400, { ok: false, error: error instanceof Error ? error.message : "Settings could not be saved." }); }
    return true;
  };
}
