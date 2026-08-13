export const GENERATABLE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const GIF_HEADER_LENGTH = 13;
const DEFAULT_GIF_SCAN_BYTES = 512 * 1024;

function byteAt(bytes, index) {
  return index < bytes.length ? bytes[index] : undefined;
}

function skipGifSubBlocks(bytes, offset, limit) {
  let cursor = offset;
  while (cursor < limit) {
    const size = byteAt(bytes, cursor);
    if (size === undefined) return { complete: false, offset: cursor };
    cursor += 1;
    if (size === 0) return { complete: true, offset: cursor };
    if (cursor + size > limit) return { complete: false, offset: cursor };
    cursor += size;
  }
  return { complete: false, offset: cursor };
}

/** Checks a GIF container without decoding pixels; ambiguous files remain unverified. */
export async function inspectGifAnimation(file, maxBytes = DEFAULT_GIF_SCAN_BYTES) {
  const scanBytes = Math.min(Math.max(0, maxBytes), file.size);
  const bytes = new Uint8Array(await file.slice(0, scanBytes).arrayBuffer());
  const header = String.fromCharCode(...bytes.slice(0, 6));
  if (bytes.length < GIF_HEADER_LENGTH || (header !== "GIF87a" && header !== "GIF89a")) {
    return { animated: false, verified: false };
  }

  let cursor = GIF_HEADER_LENGTH;
  const packedFields = bytes[10];
  if (packedFields & 0x80) cursor += 3 * 2 ** ((packedFields & 0x07) + 1);
  let frameCount = 0;

  while (cursor < bytes.length) {
    const marker = bytes[cursor];
    if (marker === 0x3b) return { animated: false, verified: frameCount === 1 };
    if (marker === 0x21) {
      if (cursor + 2 > bytes.length) return { animated: false, verified: false };
      const skipped = skipGifSubBlocks(bytes, cursor + 2, bytes.length);
      if (!skipped.complete) return { animated: false, verified: false };
      cursor = skipped.offset;
      continue;
    }
    if (marker !== 0x2c) return { animated: false, verified: false };
    frameCount += 1;
    if (frameCount > 1) return { animated: true, verified: true };
    if (cursor + 10 > bytes.length) return { animated: false, verified: false };
    const imagePackedFields = bytes[cursor + 9];
    cursor += 10;
    if (imagePackedFields & 0x80) {
      const localColorTableBytes = 3 * 2 ** ((imagePackedFields & 0x07) + 1);
      if (cursor + localColorTableBytes > bytes.length) return { animated: false, verified: false };
      cursor += localColorTableBytes;
    }
    if (cursor >= bytes.length) return { animated: false, verified: false };
    cursor += 1;
    const skipped = skipGifSubBlocks(bytes, cursor, bytes.length);
    if (!skipped.complete) return { animated: false, verified: false };
    cursor = skipped.offset;
  }
  return { animated: false, verified: false };
}

export function generationCompatibility(attachment) {
  const type = attachment.file?.type ?? attachment.type ?? "";
  if (!GENERATABLE_IMAGE_TYPES.has(type)) {
    return { allowed: false, reason: "Generate supports PNG, JPEG, WebP, and non-animated GIF images. Remove BMP images to generate." };
  }
  if (type === "image/gif" && attachment.generationGif?.animated) {
    return { allowed: false, reason: "Generate is unavailable while an animated GIF is attached. Remove the animated GIF to generate." };
  }
  if (type === "image/gif" && !attachment.generationGif?.verified) {
    return { allowed: false, reason: "Generate needs a browser-verified non-animated GIF. Remove this GIF or choose a PNG, JPEG, or WebP image." };
  }
  return { allowed: true, reason: "" };
}

export function generationCompatibilityReason(attachments) {
  for (const attachment of attachments) {
    const compatibility = generationCompatibility(attachment);
    if (!compatibility.allowed) return compatibility.reason;
  }
  return "";
}

/** Preserve the editor when a provider response is not a valid successful replacement. */
export function markdownAfterGeneration(currentMarkdown, result) {
  return result?.outcome === "success" && typeof result.markdown === "string" && result.markdown.trim()
    ? result.markdown
    : currentMarkdown;
}
