import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Vite denies local settings and preserves sensitive-file deny patterns", async () => {
  const config = await readFile(new URL("../vite.config.js", import.meta.url), "utf8");
  for (const pattern of [".local-settings.json", ".local-settings.*.tmp", ".env", ".env.*", "*.{crt,pem}", "*.key", "**/.git/**"]) assert.match(config, new RegExp(pattern.replace(/[.*{}]/g, "\\$&")));
});
