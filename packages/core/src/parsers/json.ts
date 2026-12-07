import type { TestReport } from "../model.js";
import { type Checked, type ParseError, type ParseResult, parsed, unexpected } from "./result.js";

// Reading untrusted JSON reports. Each reader returns the value with a precise type, or abandons
// the report naming the first value that doesn't fit by its path, e.g. `$.suites[0].title`.

/** Parses `text` as JSON, then reads the report out of it with `read`. */
export function parseJsonReport(text: string, read: (json: unknown) => TestReport): ParseResult {
  const json = parseJson(text);
  return json.ok ? parsed(() => read(json.value)) : json;
}

/** Parses untrusted `text` as JSON. A syntax error quotes none of the text. */
export function parseJson(text: string): Checked<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { ok: false, error: syntaxError(error.message) };
  }
}

/**
 * A syntax error that says where the JSON broke but quotes none of it. V8's own message can quote
 * the start of the input (`Unexpected token 's', "{"m": secret-tok"... is not valid JSON`), and a
 * report can hold failure output (ADR-0002).
 */
function syntaxError(message: string): ParseError {
  if (message === "Unexpected end of JSON input") {
    return { kind: "syntax", message: "unexpected end of JSON input" };
  }
  // Only messages that quote nothing end with the position, e.g. "Expected ',' or '}' after
  // property value in JSON at position 6 (line 1 column 7)".
  const position = / at position \d+ \(line (\d+) column (\d+)\)$/.exec(message);
  return position === null
    ? { kind: "syntax", message: "not valid JSON" }
    : {
        kind: "syntax",
        message: "not valid JSON",
        line: Number(position[1]),
        column: Number(position[2]),
      };
}

export type JsonObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const object = (value: unknown, path: string): JsonObject =>
  isObject(value) ? value : unexpected(path, "an object");

export const array = (value: unknown, path: string): readonly unknown[] =>
  Array.isArray(value) ? value : unexpected(path, "an array");

export const string = (value: unknown, path: string): string =>
  typeof value === "string" ? value : unexpected(path, "a string");

export function oneOf<const T extends string>(
  allowed: readonly T[],
  value: unknown,
  path: string,
): T {
  const match = allowed.find((candidate) => candidate === value);
  return match ?? unexpected(path, `one of ${allowed.map((v) => JSON.stringify(v)).join(", ")}`);
}

/** A count such as a run attempt: a whole number from 1. */
export const positiveInteger = (value: unknown, path: string): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1
    ? value
    : unexpected(path, "a positive integer");

/** A duration or other count: finite and not negative. */
export const nonNegative = (value: unknown, path: string): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : unexpected(path, "a non-negative number");
