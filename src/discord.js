export const MAX_IMAGE_COUNT = 10;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;
export const SUPPORTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);

export function hasPostContent(message, attachments) { return Boolean(message.trim()) || attachments.length > 0; }

export function imageSelectionError(existing, added) {
  if (added.some((file) => !SUPPORTED_IMAGE_TYPES.has(file.type))) return "Paste PNG, JPEG, GIF, WebP, or BMP images.";
  const tooLarge = added.find((file) => file.size > MAX_IMAGE_BYTES);
  if (tooLarge) return `“${tooLarge.name || "Unnamed image"}” exceeds the 10 MiB per-image limit.`;
  if (existing.length + added.length > MAX_IMAGE_COUNT) return `A post can include at most ${MAX_IMAGE_COUNT} images.`;
  if ([...existing, ...added].reduce((total, file) => total + file.size, 0) > MAX_TOTAL_IMAGE_BYTES) return "Images exceed the 40 MiB combined limit.";
  return "";
}

export async function detectedImageType(file) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer()); const text = String.fromCharCode(...bytes);
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  if (text.startsWith("BM")) return "image/bmp";
  return "";
}

export function fileDataUrl(file) {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error("The image could not be read.")); reader.onload = () => resolve(reader.result); reader.readAsDataURL(file); });
}
