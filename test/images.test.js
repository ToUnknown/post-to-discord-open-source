import assert from "node:assert/strict";
import test from "node:test";
import { MAX_TOTAL_IMAGE_BYTES, validateImageDataUrls } from "../server/images.js";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const data = `data:image/png;base64,${png.toString("base64")}`;

test("accepts signed bounded data images and rejects malformed values", () => {
  assert.equal(validateImageDataUrls([data])[0].mime, "image/png");
  assert.throws(() => validateImageDataUrls(["https://example.com/image.png"]));
  assert.throws(() => validateImageDataUrls([`data:image/png;base64,${Buffer.from("not png").toString("base64")}`]));
  assert.throws(() => validateImageDataUrls(Array.from({ length: 11 }, () => data)));
  assert.ok(MAX_TOTAL_IMAGE_BYTES < 10 * 10 * 1024 * 1024);
});
