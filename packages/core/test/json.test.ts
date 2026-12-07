import { describe, expect, it } from "vitest";
import type { ParseResult } from "../src/index.js";
import { parseJsonReport } from "../src/parsers/json.js";

const parse = (text: string): ParseResult =>
  parseJsonReport(text, () => ({ tests: [], failedFiles: [] }));

describe("parseJsonReport syntax errors", () => {
  // V8 quotes the start of the input in some messages (`Unexpected token 's', "{"m": secret-tok"...
  // is not valid JSON`), and a report can hold failure output (ADR-0002).
  it.each([
    ["an unexpected token", '{"message": secret-token-123}'],
    ["a bare word", "secret-token-123 and more"],
    ["a trailing comma", '["secret-token-123",]'],
  ])("keeps the report's text out of the message: %s", (_label, text) => {
    const result = parse(text);
    expect(result).toMatchObject({ ok: false, error: { kind: "syntax" } });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["a missing comma", '{"a":1\n "b":2}', { line: 2, column: 2 }],
    ["text after the report", '{"a":1}}', { line: 1, column: 8 }],
  ])("keeps the line and column of %s", (_label, text, position) => {
    expect(parse(text)).toEqual({
      ok: false,
      error: { kind: "syntax", message: "not valid JSON", ...position },
    });
  });

  it.each([
    ["an empty file", ""],
    ["a truncated report", '{"suites": ['],
  ])("reports %s as the input ending too soon", (_label, text) => {
    expect(parse(text)).toEqual({
      ok: false,
      error: { kind: "syntax", message: "unexpected end of JSON input" },
    });
  });

  it("throws on a programming error instead of reporting a syntax error", () => {
    const text = {
      toString() {
        throw new RangeError("not a string");
      },
    };
    expect(() => parse(text as unknown as string)).toThrow(RangeError);
  });
});
