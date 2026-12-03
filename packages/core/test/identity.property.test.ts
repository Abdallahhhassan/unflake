import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { TestIdentity } from "../src/index.js";
import { normalizeIdentity, testIdOf } from "../src/index.js";

// Strings built from the characters the normalization rules care about (whitespace, path
// separators, dots, case, combining marks), mixed with arbitrary Unicode and lone surrogates.
// Named code points: the formatter rewrites unicode escapes as invisible literals.
const NO_BREAK_SPACE = String.fromCodePoint(0x00a0);
const COMBINING_ACUTE = String.fromCodePoint(0x0301);
const E_ACUTE = String.fromCodePoint(0x00e9);
const tricky = fc.constantFrom(
  " ",
  "\t",
  "\n",
  NO_BREAK_SPACE,
  "\\",
  "/",
  ".",
  "A",
  "e",
  COMBINING_ACUTE,
  E_ACUTE,
);
const anyChar = fc.string({ unit: "binary", minLength: 1, maxLength: 1 });
const loneSurrogate = fc
  .integer({ min: 0xd800, max: 0xdfff })
  .map((code) => String.fromCharCode(code));
const text = fc.string({ unit: fc.oneof(tricky, tricky, anyChar, loneSurrogate), maxLength: 24 });

const identityArb: fc.Arbitrary<TestIdentity> = fc
  .record({
    framework: text,
    file: fc.option(text, { nil: undefined }),
    suite: fc.array(text, { maxLength: 4 }),
    name: text,
  })
  .map(({ file, ...rest }) => (file === undefined ? rest : { ...rest, file }));

describe("normalizeIdentity properties", () => {
  it("is idempotent: normalizing twice changes nothing more", () => {
    fc.assert(
      fc.property(identityArb, (identity) => {
        const once = normalizeIdentity(identity);
        expect(normalizeIdentity(once)).toEqual(once);
      }),
      { numRuns: 500 },
    );
  });
});

describe("testIdOf properties", () => {
  it("is always 32 lowercase hex characters", () => {
    fc.assert(
      fc.property(identityArb, (identity) => {
        expect(testIdOf(identity)).toMatch(/^[0-9a-f]{32}$/);
      }),
    );
  });

  it("depends only on the normalized identity", () => {
    fc.assert(
      fc.property(identityArb, (identity) => {
        expect(testIdOf(normalizeIdentity(identity))).toBe(testIdOf(identity));
      }),
    );
  });

  it("does not care which path separator the report used", () => {
    fc.assert(
      fc.property(identityArb, text, (identity, file) => {
        const forward = { ...identity, file: file.replaceAll("\\", "/") };
        const backward = { ...identity, file: file.replaceAll("/", "\\") };
        expect(testIdOf(backward)).toBe(testIdOf(forward));
      }),
    );
  });

  it("gives different tests different IDs", () => {
    fc.assert(
      fc.property(identityArb, identityArb, (a, b) => {
        fc.pre(JSON.stringify(normalizeIdentity(a)) !== JSON.stringify(normalizeIdentity(b)));
        expect(testIdOf(a)).not.toBe(testIdOf(b));
      }),
      { numRuns: 500 },
    );
  });
});
