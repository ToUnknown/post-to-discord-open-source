import { isSameOrigin, readJsonBody, sendJson } from "./http.js";
import { validateImageDataUrls } from "./images.js";
import { normalizeDiscordWebhook, readSettings } from "./settings.js";

export const MAX_POST_REQUEST_BYTES = 56 * 1024 * 1024;
export const MAX_DISCORD_POST_LENGTH = 2_000;

export async function sendDiscordWebhook(webhookUrl, message, images, fetchImpl = fetch) {
  const payload = { content: message, allowed_mentions: { parse: [] } };
  const request = { method: "POST", referrerPolicy: "no-referrer" };
  if (images.length) {
    const form = new FormData();
    form.append("payload_json", JSON.stringify(payload));
    images.forEach((image, index) => form.append(`files[${index}]`, new Blob([image.bytes], { type: image.mime }), `image-${index + 1}.${image.mime.split("/")[1]}`));
    request.body = form;
  } else {
    request.headers = { "Content-Type": "application/json" };
    request.body = JSON.stringify(payload);
  }
  let response;
  try {
    const endpoint = new URL(normalizeDiscordWebhook(webhookUrl));
    endpoint.pathname = endpoint.pathname.replace("/api/webhooks/", "/api/v10/webhooks/");
    endpoint.searchParams.set("wait", "true");
    response = await fetchImpl(endpoint, request);
  }
  catch { throw new Error("The Discord send did not complete."); }
  if (!response?.ok) throw new Error("The Discord send did not complete.");
  let result; try { result = await response.json(); } catch { throw new Error("Discord did not confirm the sent post."); }
  if (typeof result?.id !== "string" || (images.length && result.attachments?.length !== images.length)) throw new Error("Discord did not confirm the sent post.");
  return { imageCount: images.length };
}

export function createPostHandler({ fetchImpl = fetch, settingsReader = readSettings } = {}) {
  return async function handlePost(request, response) {
    if (request.method !== "POST") { response.setHeader("Allow", "POST"); sendJson(response, 405, { ok: false, error: "Method not allowed." }); return true; }
    if (!isSameOrigin(request)) { sendJson(response, 403, { ok: false, error: "Request origin is not allowed." }); return true; }
    try {
      const body = await readJsonBody(request, MAX_POST_REQUEST_BYTES);
      if (!body || typeof body.destination !== "string" || typeof body.message !== "string" || body.message.length > MAX_DISCORD_POST_LENGTH) throw new Error("The post is invalid.");
      const images = validateImageDataUrls(body.images);
      if (!body.message.trim() && !images.length) throw new Error("Add text or an image before sending.");
      const settings = await settingsReader();
      const webhookUrl = settings.webhooks[body.destination];
      if (!webhookUrl) throw new Error("That destination is unavailable.");
      const result = await sendDiscordWebhook(webhookUrl, body.message, images, fetchImpl);
      sendJson(response, 200, { ok: true, destination: body.destination, imageCount: result.imageCount });
    } catch (error) { sendJson(response, 400, { ok: false, error: error instanceof Error ? error.message : "The Discord send did not complete." }); }
    return true;
  };
}
