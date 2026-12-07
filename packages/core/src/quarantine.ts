import type { Digest, DigestTest } from "./digest.js";
import { isTestId, type TestId } from "./identity.js";
import { outcomeOf } from "./outcome.js";
import { array, type JsonObject, object, parseJson, string } from "./parsers/json.js";
import { checked, type ParseError, unexpected } from "./parsers/result.js";

// A repository's local quarantine list (docs/adr/0008-github-action.md): tests whose failures
// shouldn't fail the job, each with a reason and a date when that stops.

/** A calendar date, `YYYY-MM-DD`. Such dates sort as strings in time order. */
export type IsoDate = string;

export interface QuarantineEntry {
  readonly id: TestId;
  /** Why the test is quarantined, e.g. a link to the issue tracking the fix. */
  readonly reason: string;
  /** The last day the entry applies. Every entry ends, so quarantine can't become permanent. */
  readonly expires: IsoDate;
  /** The test's title, for people reading the file. Matching uses `id` only. */
  readonly name?: string;
}

export interface Quarantine {
  readonly tests: readonly QuarantineEntry[];
}

export type QuarantineResult =
  | { readonly ok: true; readonly quarantine: Quarantine }
  | { readonly ok: false; readonly error: ParseError };

export const NO_QUARANTINE: Quarantine = { tests: [] };

/**
 * Reads a quarantine file. People write it by hand, so a key it doesn't define is an error rather
 * than ignored: a misspelled `expires` must not go unnoticed.
 */
export function readQuarantine(text: string): QuarantineResult {
  const json = parseJson(text);
  if (!json.ok) return json;
  const result = checked(() => readFile(json.value));
  return result.ok ? { ok: true, quarantine: result.value } : result;
}

function readFile(json: unknown): Quarantine {
  const file = only(object(json, "$"), "$", ["tests"]);
  const seen = new Set<string>();
  const tests = array(file.tests, "$.tests").map((value, index) => {
    const path = `$.tests[${index}]`;
    const entry = readEntry(value, path);
    if (seen.has(entry.id)) unexpected(`${path}.id`, "an ID not already in the list");
    seen.add(entry.id);
    return entry;
  });
  return { tests };
}

function readEntry(value: unknown, path: string): QuarantineEntry {
  const entry = only(object(value, path), path, ["id", "reason", "expires", "name"]);
  const id = string(entry.id, `${path}.id`);
  if (!isTestId(id)) unexpected(`${path}.id`, "a test ID: 32 lowercase hexadecimal digits");
  const reason = string(entry.reason, `${path}.reason`);
  if (reason.trim() === "") unexpected(`${path}.reason`, "a reason that isn't blank");
  const expires = string(entry.expires, `${path}.expires`);
  if (!isIsoDate(expires)) unexpected(`${path}.expires`, "a date as YYYY-MM-DD");
  const read = { id, reason, expires };
  return entry.name === undefined ? read : { ...read, name: string(entry.name, `${path}.name`) };
}

function only(value: JsonObject, path: string, keys: readonly string[]): JsonObject {
  const extra = Object.keys(value).find((key) => !keys.includes(key));
  if (extra !== undefined) unexpected(`${path}.${extra}`, `no other keys than ${keys.join(", ")}`);
  return value;
}

/** Whether `value` is a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string): value is IsoDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
}

/** A run's failures, split by what the quarantine list says about them. */
export interface Triage {
  /** Tests whose every attempt failed and that no active entry covers. */
  readonly failed: readonly DigestTest[];
  /** Failed tests an active entry covers, with that entry. */
  readonly quarantined: readonly QuarantinedTest[];
  /** Tests that failed, then passed, in this run. They didn't fail the run. */
  readonly flaky: readonly DigestTest[];
  /** Files that failed outside any test. Quarantine never covers them: nothing in them ran. */
  readonly failedFiles: readonly string[];
  /** Entries whose date has passed. They cover nothing any more. */
  readonly expired: readonly QuarantineEntry[];
}

export interface QuarantinedTest {
  readonly test: DigestTest;
  readonly entry: QuarantineEntry;
}

/** Sorts the digest's failures by the entries active on `today`: those that expire later. */
export function triage(digest: Digest, quarantine: Quarantine, today: IsoDate): Triage {
  const active = new Map<string, QuarantineEntry>();
  const expired: QuarantineEntry[] = [];
  for (const entry of quarantine.tests) {
    if (entry.expires < today) expired.push(entry);
    else active.set(entry.id, entry);
  }

  const failed: DigestTest[] = [];
  const quarantined: QuarantinedTest[] = [];
  const flaky: DigestTest[] = [];
  for (const test of digest.tests) {
    const outcome = outcomeOf(test.attempts);
    if (outcome === "flaky") flaky.push(test);
    if (outcome !== "failed") continue;
    const entry = active.get(test.id);
    if (entry === undefined) failed.push(test);
    else quarantined.push({ test, entry });
  }
  return { failed, quarantined, flaky, failedFiles: digest.failedFiles, expired };
}
