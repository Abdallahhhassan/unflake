import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/sha256.js";

describe("sha256Hex", () => {
  // Example vectors from FIPS 180-4 (and the well-known empty-string digest).
  it.each<[string, string, string]>([
    ["empty string", "", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["one block", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "two blocks",
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    ],
  ])("%s", (_label, input, expected) => {
    expect(sha256Hex(input)).toBe(expected);
  });

  // Messages of 55 and 56 bytes straddle the point where the length no longer fits in the
  // final block, and 64 bytes fills a block exactly. Off-by-one padding bugs show up here.
  it.each([55, 56, 63, 64, 65, 119, 120])("pads a %i-byte message correctly", (length) => {
    const input = "a".repeat(length);
    expect(sha256Hex(input)).toBe(createHash("sha256").update(input, "utf8").digest("hex"));
  });
});

// One character per unit, mixing ASCII, multi-byte UTF-8, astral code points and lone
// surrogates, which must be encoded as U+FFFD exactly as Node (and TextEncoder) do.
const loneSurrogate = fc
  .integer({ min: 0xd800, max: 0xdfff })
  .map((code) => String.fromCharCode(code));
const anyText = fc.string({
  unit: fc.oneof(fc.string({ unit: "binary", minLength: 1, maxLength: 1 }), loneSurrogate),
  maxLength: 200,
});

describe("sha256Hex properties", () => {
  it("matches node:crypto for any string, encoded as UTF-8", () => {
    fc.assert(
      fc.property(anyText, (text) => {
        expect(sha256Hex(text)).toBe(createHash("sha256").update(text, "utf8").digest("hex"));
      }),
      { numRuns: 500 },
    );
  });
});
