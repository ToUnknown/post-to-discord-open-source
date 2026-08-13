import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { isSameOrigin, readJsonBody, sendJson } from "./http.js";

const MAX_REQUEST_BYTES = 8_192;
const MAX_URLS_PER_BATCH = 6;
const MAX_HTML_BYTES = 768_000;
const MAX_REDIRECTS = 4;
const REQUEST_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 120;
const TRACKING_PARAMETERS = new Set([
  "_ga",
  "dclid",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "msclkid",
  "vero_conv",
  "vero_id",
]);
const metadataCache = new Map();

function parseIpv4(address) {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    ? parts
    : null;
}

function isPrivateIpv4(address) {
  const parts = parseIpv4(address);
  if (!parts) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0) || a >= 224;
}

export function isPrivateAddress(address) {
  const normalized = address.toLowerCase().split("%")[0];
  if (isIP(normalized) === 4) return isPrivateIpv4(normalized);
  if (isIP(normalized) !== 6) return true;
  if (normalized.startsWith("::ffff:") || normalized.startsWith("::")) return true;
  return /^(?:0+:){7}0*$/.test(normalized) ||
    /^(?:0+:){7}0*1$/.test(normalized) ||
    normalized.startsWith("fc") || normalized.startsWith("fd") ||
    /^fe[89ab]/.test(normalized) || normalized.startsWith("ff") ||
    normalized.startsWith("2001:db8");
}

export function normalizePreviewUrl(value, base) {
  const url = new URL(value, base);
  const hostname = url.hostname.toLowerCase();
  const address = hostname.replace(/^\[|\]$/gu, "");
  if (!/^https?:$/u.test(url.protocol)) throw new Error("Only HTTP(S) links are supported.");
  if (url.username || url.password) throw new Error("Credentialed URLs are not supported.");
  if (url.port && !["80", "443"].includes(url.port)) throw new Error("Non-standard ports are not supported.");
  if (isIP(address) || hostname === "localhost" || hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") || hostname.endsWith(".internal") || hostname.endsWith(".lan")) {
    throw new Error("Local links are not supported.");
  }
  url.hash = "";
  return url;
}

export function stripTrackingParameters(value) {
  const url = normalizePreviewUrl(value);
  for (const key of [...url.searchParams.keys()]) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith("utm_") || TRACKING_PARAMETERS.has(lowerKey)) url.searchParams.delete(key);
  }
  return url;
}

async function resolvePublicAddress(hostname) {
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("The destination address is not public.");
  }
  return addresses[0];
}

async function requestOnce(url, maxBytes, acceptHeader) {
  const resolved = await resolvePublicAddress(url.hostname);
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method: "GET",
      headers: {
        Accept: acceptHeader,
        "Accept-Encoding": "identity",
        "User-Agent": "PostToDiscordLinkPreview/1.0",
      },
      lookup: (_hostname, options, callback) => {
        if (options?.all) callback(null, [resolved]);
        else callback(null, resolved.address, resolved.family);
      },
    }, (incoming) => {
      const chunks = [];
      let totalBytes = 0;
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        incoming.destroy();
        reject(error);
      };
      incoming.on("data", (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) return fail(new Error("The response is too large."));
        chunks.push(chunk);
      });
      incoming.on("end", () => {
        if (settled) return;
        settled = true;
        resolve({ statusCode: incoming.statusCode ?? 0, headers: incoming.headers, body: Buffer.concat(chunks) });
      });
      incoming.on("error", fail);
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error("The request timed out.")));
    request.on("error", reject);
    request.end();
  });
}

async function safeFetch(value, { maxBytes, accepts, acceptHeader }) {
  let url = normalizePreviewUrl(value);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const result = await requestOnce(url, maxBytes, acceptHeader);
    if (result.statusCode >= 300 && result.statusCode < 400 && result.headers.location) {
      url = normalizePreviewUrl(result.headers.location, url);
      continue;
    }
    if (result.statusCode < 200 || result.statusCode >= 300) throw new Error("The remote server did not return a successful response.");
    const contentType = String(result.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
    if (!accepts(contentType)) throw new Error("The response type is not supported.");
    return { ...result, contentType, url };
  }
  throw new Error("The link redirected too many times.");
}

function decodeHtml(value) {
  const named = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"' };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|nbsp|quot);/giu, (entity, code) => {
    if (code.toLowerCase().startsWith("#x")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith("#")) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return named[code.toLowerCase()] ?? entity;
  });
}

function textValue(value, maxLength) {
  return decodeHtml(value).replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim().slice(0, maxLength);
}

function getAttribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, "i"));
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
}

function collectMetadata(html) {
  const metadata = new Map();
  for (const match of html.matchAll(/<meta\b[^>]*>/giu)) {
    const tag = match[0];
    const key = (getAttribute(tag, "property") || getAttribute(tag, "name")).toLowerCase();
    const content = getAttribute(tag, "content");
    if (key && content && !metadata.has(key)) metadata.set(key, content);
  }
  return metadata;
}

function firstMetadata(metadata, keys) {
  for (const key of keys) if (metadata.get(key)) return metadata.get(key);
  return "";
}

function siteLabel(url) {
  return url.hostname.replace(/^www\./u, "");
}

export function minimalPreview(value) {
  const url = normalizePreviewUrl(value);
  const siteName = siteLabel(url) || "Link";
  return { url: url.href, siteName, title: siteName, description: "", imageUrl: "", status: "minimal" };
}

function trimCache() {
  while (metadataCache.size > MAX_CACHE_ENTRIES) metadataCache.delete(metadataCache.keys().next().value);
}

export async function createPreview(value) {
  const requestedUrl = stripTrackingParameters(value);
  const cached = metadataCache.get(requestedUrl.href);
  if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return cached.preview;
  let preview;
  try {
    const response = await safeFetch(requestedUrl, {
      maxBytes: MAX_HTML_BYTES,
      accepts: (contentType) => contentType === "text/html" || contentType === "application/xhtml+xml",
      acceptHeader: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
    });
    const html = response.body.toString("utf8");
    const metadata = collectMetadata(html);
    const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1] ?? "";
    const siteName = textValue(firstMetadata(metadata, ["og:site_name"]), 80) || siteLabel(response.url);
    const title = textValue(firstMetadata(metadata, ["og:title", "twitter:title"]) || titleTag, 180) || siteName;
    const description = textValue(firstMetadata(metadata, ["og:description", "twitter:description", "description"]), 320);
    const imageValue = firstMetadata(metadata, ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]);
    let imageUrl = "";
    if (imageValue) {
      try {
        const candidate = normalizePreviewUrl(decodeHtml(imageValue), response.url);
        await resolvePublicAddress(candidate.hostname);
        imageUrl = candidate.href;
      } catch { imageUrl = ""; }
    }
    preview = { url: requestedUrl.href, siteName, title, description, imageUrl, status: imageUrl ? "rich" : description ? "text" : "minimal" };
  } catch {
    preview = minimalPreview(requestedUrl);
  }
  metadataCache.set(requestedUrl.href, { createdAt: Date.now(), preview });
  trimCache();
  return preview;
}

export async function handleLinkPreviews(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    sendJson(response, 405, { ok: false, error: "Method not allowed." });
    return true;
  }
  if (!isSameOrigin(request)) {
    sendJson(response, 403, { ok: false, error: "Request origin is not allowed." });
    return true;
  }
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    sendJson(response, 415, { ok: false, error: "JSON is required." });
    return true;
  }
  try {
    const body = await readJsonBody(request, MAX_REQUEST_BYTES);
    if (!Array.isArray(body?.urls) || !body.urls.length || body.urls.length > MAX_URLS_PER_BATCH) {
      sendJson(response, 400, { ok: false, error: "Provide between one and six links." });
      return true;
    }
    if (body.urls.some((url) => typeof url !== "string")) {
      sendJson(response, 400, { ok: false, error: "Every link must be a string." });
      return true;
    }
    const previews = await Promise.all(body.urls.map((url) => createPreview(url)));
    sendJson(response, 200, { ok: true, previews });
  } catch {
    sendJson(response, 400, { ok: false, error: "The link preview request is invalid." });
  }
  return true;
}
