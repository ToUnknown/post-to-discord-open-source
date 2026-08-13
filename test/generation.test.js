import assert from "node:assert/strict";
import test from "node:test";
import { buildOpenAiRequest, composeDiscordPost, createGenerationHandler, generateDiscordPost, parseGenerationOutcome, sourceUrls } from "../server/generation.js";
import { markdownAfterGeneration } from "../src/generation.js";

test("X URLs use required web search when no bearer token is configured", () => {
  const request = buildOpenAiRequest({ markdown: "https://x.com/example/status/123", images: [], urls: ["https://x.com/example/status/123"], xContext: "", xBearerToken: "" });
  assert.deepEqual(request.tools, [{ type: "web_search" }]); assert.equal(request.tool_choice, "required");
});

test("X bearer token retains direct X context without adding unnecessary search", async () => {
  const calls = [];
  await generateDiscordPost({ markdown: "https://x.com/example/status/123", settings: { openaiApiKey: "mock-key", xBearerToken: "mock-x", webhooks: {} }, fetchImpl: async (url, options) => { calls.push({ url: String(url), options }); if (String(url).startsWith("https://api.x.com")) return { ok: true, json: async () => ({ data: [{ id: "123", text: "context" }] }) }; return { ok: true, json: async () => ({ output_text: JSON.stringify({ outcome: "success", markdown: "A [reaction](https://x.com/example/status/123)", detail: "" }) }) }; } });
  const provider = JSON.parse(calls.at(-1).options.body); assert.equal("tools" in provider, false); assert.match(provider.input[0].content[0].text, /Verified X API context/);
});

test("only exact X and Twitter hosts use direct X context", async () => {
  for (const url of ["https://fox.com/example/status/123", "https://nottwitter.com/example/status/123"]) {
    const calls = [];
    await generateDiscordPost({ markdown: url, settings: { openaiApiKey: "mock-key", xBearerToken: "mock-x", webhooks: {} }, fetchImpl: async (endpoint, options = {}) => { calls.push({ endpoint: String(endpoint), options }); return { ok: true, json: async () => ({ output_text: JSON.stringify({ outcome: "success", markdown: `A [reaction](${url})`, detail: "" }) }) }; } });
    assert.equal(calls.some((call) => call.endpoint.startsWith("https://api.x.com")), false);
    const provider = JSON.parse(calls[0].options.body);
    assert.deepEqual(provider.tools, [{ type: "web_search" }]);
    assert.equal(provider.tool_choice, "required");
  }
});

test("refusals are distinct outcomes and do not replace editor markdown", () => {
  const refusal = parseGenerationOutcome({ output_text: JSON.stringify({ outcome: "inaccessible", markdown: "", detail: "Login required" }) }, ["https://example.com"]);
  assert.deepEqual(refusal, { outcome: "inaccessible", detail: "Login required" });
  assert.equal(markdownAfterGeneration("keep this byte-for-byte", refusal), "keep this byte-for-byte");
  assert.equal(markdownAfterGeneration("old", { outcome: "success", markdown: "new" }), "new");
});

test("URL-less inaccessible and API safety refusals are normal provider errors", () => {
  assert.throws(() => parseGenerationOutcome({ output_text: JSON.stringify({ outcome: "inaccessible", markdown: "", detail: "No page" }) }), /usable result/);
  assert.throws(() => parseGenerationOutcome({ output: [{ content: [{ type: "refusal", refusal: "safety" }] }] }, ["https://example.com"]), /usable result/);
});

test("successful generation enforces every source as one meaningful inline link", () => {
  assert.throws(() => parseGenerationOutcome({ output_text: JSON.stringify({ outcome: "success", markdown: "Plain text", detail: "" }) }, ["https://example.com"]), /inline links/);
  assert.throws(() => parseGenerationOutcome({ output_text: JSON.stringify({ outcome: "success", markdown: "[https://example.com](https://example.com)", detail: "" }) }, ["https://example.com"]), /inline links/);
});

test("source URLs clean Markdown targets, punctuation, duplicates, and balanced parentheses", () => {
  assert.deepEqual(sourceUrls("[OpenAI](https://openai.com/) https://example.com/a(b). https://example.com/a(b)! https://skip.example `https://code.example`"), ["https://openai.com/", "https://example.com/a(b)", "https://skip.example"]);
});

test("source URLs ignore indented Markdown code blocks", () => {
  assert.deepEqual(sourceUrls("https://example.com/visible\n    https://example.com/four-spaces\n\thttps://example.com/tab"), ["https://example.com/visible"]);
});

test("source URLs ignore closed, unclosed, and long Markdown fences", () => {
  assert.deepEqual(sourceUrls("https://example.com/visible\n````js\nhttps://example.com/closed\n````\n~~~ note\nhttps://example.com/unclosed"), ["https://example.com/visible"]);
});

test("generation rejects source/link footer lines but permits ordinary source prose", () => {
  const url = "https://example.com";
  assert.throws(() => composeDiscordPost(`Sources: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`## Links: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`**Sources:** [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`- Sources: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`## Sources : [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`> *Link* : [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`~~Sources~~: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`**~~Links~~** : [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`> > Sources: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`- > Sources: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`- - Sources: [Example](${url})`, [url]), /usable result/);
  assert.throws(() => composeDiscordPost(`1. - **Sources** : [Example](${url})`, [url]), /usable result/);
  assert.equal(composeDiscordPost(`This source matters: [Example](${url})`, [url]), `This source matters: [Example](${url})`);
});

test("only real non-image links outside Markdown code satisfy supplied sources", () => {
  const url = "https://example.com";
  for (const post of [
    `![Example](${url})`,
    `\`[Example](${url})\``,
    `~~~\n[Example](${url})\n~~~`,
    `    [Example](${url})`,
  ]) assert.throws(() => composeDiscordPost(post, [url]), /inline links/);
  assert.equal(composeDiscordPost(`A [real link](${url})`, [url]), `A [real link](${url})`);
});

test("AST link validation rejects escaped syntax and image-derived source targets", () => {
  const url = "https://example.com";
  assert.throws(() => composeDiscordPost(`\\[escaped](${url})`, [url]), /inline links/);
  assert.throws(() => composeDiscordPost(`![alt [nested](${url})](data:image/png;base64,AAAA)`, [url]), /inline links/);
  assert.throws(() => composeDiscordPost(`[![alt](data:image/png;base64,AAAA)](${url})`, [url]), /inline links/);
});

test("AST validation rejects generated image nodes nested inside real links", () => {
  const url = "https://source.example/a";
  assert.throws(() => composeDiscordPost(`[read ![alt](https://evil.example/x)](${url})`, [url]), /inline links/);
  assert.throws(() => composeDiscordPost(`[read ![alt](${url})](${url})`, [url]), /inline links/);
});

test("AST link validation rejects HTTP URLs in human labels and titles", () => {
  const url = "https://source.example/a";
  assert.throws(() => composeDiscordPost(`A [read https://evil.example/x](${url})`, [url]), /inline links/);
  assert.throws(() => composeDiscordPost(`[read](${url} "https://evil.example/x")`, [url]), /inline links/);
  assert.equal(composeDiscordPost(`[read](${url} "Useful source")`, [url]), `[read](${url} "Useful source")`);
});

test("AST footer detection sees inline-code labels in nested Markdown structure", () => {
  const url = "https://source.example/a";
  assert.throws(() => composeDiscordPost(`> - **\`Sources\`**: [read](${url})`, [url]), /usable result/);
  assert.equal(composeDiscordPost(`A source is [read](${url})`, [url]), `A source is [read](${url})`);
});

test("generation handler returns an inaccessible response rather than generated markdown", async () => {
  const handler = createGenerationHandler({
    settingsReader: async () => ({ openaiApiKey: "mock-key", xBearerToken: "", webhooks: {} }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ output_text: JSON.stringify({ outcome: "inaccessible", markdown: "", detail: "Page requires access" }) }) }),
  });
  const response = { body: "", setHeader() {}, end(body) { this.body = body; } };
  await handler({ method: "POST", headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" }, body: JSON.stringify({ markdown: "https://example.com", images: [] }) }, response);
  assert.deepEqual(JSON.parse(response.body), { ok: true, outcome: "inaccessible", detail: "Page requires access" });
});
