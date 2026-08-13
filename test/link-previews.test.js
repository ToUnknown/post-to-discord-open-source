import assert from "node:assert/strict";
import test from "node:test";
import { extractPreviewUrls } from "../src/link-previews.js";
import { minimalPreview, stripTrackingParameters } from "../server/link-preview.js";

test("extracts unique links in first-appearance order and ignores code", () => {
  const markdown = [
    "Read [OpenAI](https://openai.com/index/gpt-5-6/).",
    "Again: https://openai.com/index/gpt-5-6/",
    "`https://example.com/inline`",
    "```",
    "https://example.com/fenced",
    "```",
    "Then https://example.com/news?item=1.",
  ].join("\n");
  assert.deepEqual(extractPreviewUrls(markdown), [
    "https://openai.com/index/gpt-5-6/",
    "https://example.com/news?item=1",
  ]);
});

test("link previews ignore unclosed long fences and indented Markdown code", () => {
  assert.deepEqual(extractPreviewUrls("https://example.com/visible\n```` note\nhttps://example.com/unclosed\n\thttps://example.com/tab\n    https://example.com/spaces"), ["https://example.com/visible"]);
  assert.deepEqual(extractPreviewUrls("https://example.com/visible\n~~~~\nhttps://example.com/unclosed"), ["https://example.com/visible"]);
});

test("removes comprehensive advertising trackers while preserving functional parameters", () => {
  const sanitized = stripTrackingParameters(
    "https://example.com/article?id=42&utm_source=discord&fbclid=abc&mc_cid=mail&_ga=123#section",
  );
  assert.equal(sanitized.href, "https://example.com/article?id=42");
});

test("minimal previews remain clickable without unavailable copy", () => {
  assert.deepEqual(minimalPreview("https://example.com/story"), {
    url: "https://example.com/story",
    siteName: "example.com",
    title: "example.com",
    description: "",
    imageUrl: "",
    status: "minimal",
  });
});

test("literal private targets are rejected even by minimal previews", () => {
  assert.throws(() => minimalPreview("http://127.0.0.1/private"));
  assert.throws(() => minimalPreview("http://[::1]/private"));
});
