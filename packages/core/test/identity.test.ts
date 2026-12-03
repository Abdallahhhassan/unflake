import { describe, expect, it } from "vitest";
import type { TestIdentity } from "../src/index.js";
import { normalizeIdentity, testIdOf } from "../src/index.js";

const base: TestIdentity = {
  framework: "vitest",
  file: "src/cart/total.test.ts",
  suite: ["checkout"],
  name: "applies coupon",
};

const variant = (changes: Partial<TestIdentity>): TestIdentity => ({ ...base, ...changes });

/** The same identity with no `file` at all. */
const { file: _file, ...withoutFile } = base;

describe("testIdOf", () => {
  // These values pin scheme v1 (docs/adr/0005-test-identity.md). They were computed with
  // node:crypto, independently of this package. If one changes, every stored history is
  // orphaned: bump the scheme version and plan a migration instead of updating the value.
  it.each<[string, TestIdentity, string]>([
    [
      "a Vitest test with a file",
      {
        framework: "vitest",
        file: "src/checkout.test.ts",
        suite: ["checkout"],
        name: "applies coupon",
      },
      "06995c7076afcb8a9daa5f7912ae77b9",
    ],
    [
      "a pytest case without a file",
      { framework: "pytest", suite: ["TestCart"], name: "test_total[2-3]" },
      "8c2a1324f705aa637efb22909ea46ecf",
    ],
  ])("is stable for %s", (_label, identity, expected) => {
    expect(testIdOf(identity)).toBe(expected);
  });

  it("is 32 lowercase hex characters", () => {
    expect(testIdOf(base)).toMatch(/^[0-9a-f]{32}$/);
  });

  it.each<[string, TestIdentity]>([
    ["framework in another case", variant({ framework: " Vitest " })],
    ["Windows path separators", variant({ file: "src\\cart\\total.test.ts" })],
    ["`./`, `//` and `.` segments", variant({ file: "./src//cart/./total.test.ts" })],
    ["spaces around path segments", variant({ file: "src / cart/ total.test.ts" })],
    ["tabs, newlines and repeated spaces", variant({ name: " applies\t\n coupon  " })],
    ["empty and blank suite segments", variant({ suite: ["", "checkout", "  "] })],
  ])("ignores %s", (_label, identity) => {
    expect(testIdOf(identity)).toBe(testIdOf(base));
  });

  it("treats composed and decomposed Unicode as the same name", () => {
    // Named code points: the formatter rewrites unicode escapes as literals that look
    // identical, which would hide what this test compares.
    const composed = `caf${String.fromCodePoint(0x00e9)}`;
    const decomposed = `cafe${String.fromCodePoint(0x0301)}`;
    expect(composed).not.toBe(decomposed);
    expect(testIdOf(variant({ name: composed }))).toBe(testIdOf(variant({ name: decomposed })));
  });

  it.each<[string, TestIdentity]>([
    ["no file", withoutFile],
    ["an empty file", variant({ file: "" })],
    ["a blank file", variant({ file: "  " })],
    ["a file of only `.`", variant({ file: "./" })],
  ])("treats %s as an unknown file", (_label, identity) => {
    expect(testIdOf(identity)).toBe(testIdOf(withoutFile));
  });

  it.each<[string, TestIdentity, TestIdentity]>([
    [
      "suite boundaries",
      variant({ suite: ["checkout > coupons"] }),
      variant({ suite: ["checkout", "coupons"] }),
    ],
    [
      "a suite folded into the name",
      variant({ suite: ["checkout"], name: "applies coupon" }),
      variant({ suite: [], name: "checkout applies coupon" }),
    ],
    ["the framework", base, variant({ framework: "jest" })],
    ["a known file vs. none", base, withoutFile],
    ["case in the name", base, variant({ name: "Applies coupon" })],
    ["case in the file", base, variant({ file: "src/Cart/total.test.ts" })],
    ["parameterized cases", variant({ name: "adds [1, 2]" }), variant({ name: "adds [2, 1]" })],
  ])("distinguishes %s", (_label, a, b) => {
    expect(testIdOf(a)).not.toBe(testIdOf(b));
  });
});

describe("normalizeIdentity", () => {
  it("applies every rule at once", () => {
    expect(
      normalizeIdentity({
        framework: " PyTest ",
        file: ".\\tests\\\\cart\\./test_total.py ",
        suite: [" TestCart ", "", "\t"],
        name: "test_total[2-3]\n",
      }),
    ).toEqual({
      framework: "pytest",
      file: "tests/cart/test_total.py",
      suite: ["TestCart"],
      name: "test_total[2-3]",
    });
  });

  it("keeps an absolute path absolute", () => {
    expect(normalizeIdentity(variant({ file: "/repo//src/a.ts" })).file).toBe("/repo/src/a.ts");
  });

  it("drops a file that normalizes to nothing, rather than keeping an empty one", () => {
    expect(normalizeIdentity(variant({ file: " ./ " }))).not.toHaveProperty("file");
  });
});
