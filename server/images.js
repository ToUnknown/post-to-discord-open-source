export const MAX_IMAGE_COUNT = 10;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;
export const MAX_DATA_URL_LENGTH = Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 256;
export const SUPPORTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);

function signatureMatches(mime, bytes) {
  const text = String.fromCharCode(...bytes.slice(0, 12));
  if (mime === "image/png") return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
  if (mime === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === "image/gif") return text.startsWith("GIF87a") || text.startsWith("GIF89a");
  if (mime === "image/webp") return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP";
  if (mime === "image/bmp") return text.startsWith("BM");
  return false;
}

export function decodeImageDataUrl(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_DATA_URL_LENGTH) throw new Error("An image is invalid.");
  const match = value.match(/^data:(image\/(?:png|jpeg|gif|webp|bmp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || !SUPPORTED_IMAGE_TYPES.has(match[1])) throw new Error("An image is invalid.");
  const base64 = match[2];
  if (base64.length % 4 !== 0) throw new Error("An image is invalid.");
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || !signatureMatches(match[1], bytes)) throw new Error("An image is invalid.");
  return { bytes, dataUrl: value, mime: match[1] };
}

export function validateImageDataUrls(values) {
  if (!Array.isArray(values) || values.length > MAX_IMAGE_COUNT) throw new Error("Use at most ten images.");
  const images = values.map(decodeImageDataUrl);
  if (images.reduce((total, image) => total + image.bytes.length, 0) > MAX_TOTAL_IMAGE_BYTES) throw new Error("Images exceed the 40 MiB combined limit.");
  return images;
}
