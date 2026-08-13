import { useEffect, useMemo, useRef, useState } from "react";
import { maskMarkdownCode } from "./markdown-code.js";

const URL_PATTERN = /https?:\/\/[^\s<>\[\]{}"'`]+/giu;
const TRAILING_PUNCTUATION_PATTERN = /[.,!?;:]+$/u;

function cleanUrl(candidate) {
  let url = candidate.replace(TRAILING_PUNCTUATION_PATTERN, "");
  while (url.endsWith(")") && (url.match(/\(/gu)?.length ?? 0) < (url.match(/\)/gu)?.length ?? 0)) {
    url = url.slice(0, -1);
  }
  return url;
}

export function extractPreviewUrls(markdown) {
  const searchable = maskMarkdownCode(markdown);
  return [...new Set((searchable.match(URL_PATTERN) ?? []).map(cleanUrl).filter(Boolean))];
}

function fallback(url) {
  try {
    const siteName = new URL(url).hostname.replace(/^www\./u, "");
    return { url, siteName, title: siteName, description: "", imageUrl: "", status: "minimal" };
  } catch {
    return { url, siteName: "Link", title: "Link", description: "", imageUrl: "", status: "minimal" };
  }
}

export function useLinkPreviews(markdown) {
  const urls = useMemo(() => extractPreviewUrls(markdown), [markdown]);
  const key = urls.join("\n");
  const cache = useRef(new Map());
  const [previews, setPreviews] = useState([]);

  useEffect(() => {
    const controller = new AbortController();
    const active = urls;
    setPreviews(active.map((url) => cache.current.get(url) ?? { url, status: "loading" }));
    const missing = active.filter((url) => !cache.current.has(url));
    if (!missing.length) return () => controller.abort();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/link-previews", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ urls: missing }),
          signal: controller.signal,
        });
        const result = await response.json();
        (result?.previews ?? []).forEach((preview, index) => {
          cache.current.set(missing[index], preview?.url ? preview : fallback(missing[index]));
        });
      } catch {
        missing.forEach((url) => cache.current.set(url, fallback(url)));
      }
      setPreviews(active.map((url) => cache.current.get(url) ?? fallback(url)));
    }, 350);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key]);

  return previews;
}
