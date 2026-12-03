/**
 * Exhaustiveness check for discriminated unions.
 *
 * Adding a new member to a union (e.g. a new `AttemptOutcome`) turns every switch that
 * forgot to handle it into a compile error instead of a silent runtime fallthrough.
 */
export function assertNever(value: never): never {
  throw new Error(`Unhandled value: ${JSON.stringify(value)}`);
}
