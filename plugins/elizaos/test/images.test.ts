// ElizaOS registry images (docs.elizaos.ai/cli-reference/publish): images/logo.jpg 400x400 max 500KB,
// images/banner.jpg 1280x640 max 1MB. Decision F-31-3: Gate Mark on a plain dark background, made locally.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "images");

function jpegSize(buf: Buffer): { width: number; height: number } {
  assert.equal(buf.readUInt16BE(0), 0xffd8, "starts with a JPEG SOI marker");
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  throw new Error("no SOF marker found");
}

for (const [file, width, height, maxBytes] of [["logo.jpg", 400, 400, 500 * 1024], ["banner.jpg", 1280, 640, 1024 * 1024]] as const) {
  test(`images/${file} is a ${width}x${height} JPEG under ${maxBytes / 1024}KB`, () => {
    const p = path.join(DIR, file);
    assert.ok(fs.existsSync(p), `${file} missing`);
    const buf = fs.readFileSync(p);
    assert.ok(buf.length <= maxBytes, `${file} is ${buf.length} bytes`);
    assert.deepEqual(jpegSize(buf), { width, height });
  });
}
