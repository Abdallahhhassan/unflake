# 0006. Parse XML reports with `@rgrove/parse-xml`, behind one adapter

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

- JUnit XML is the common format for test reports. pytest, gotestsum, Maven Surefire and Vitest
  all write it (see [`ROADMAP.md`](../ROADMAP.md), M1), so `@unflake/core` needs an XML parser.
- Parsers live in core, which must stay pure ([ADR-0002](0002-parse-reports-on-the-client.md),
  `AGENTS.md`). Core compiles with no ambient types, so a parser that needs Node (`stream`,
  `Buffer`) or the DOM (`DOMParser`) can't be used there. Parsing runs in the CLI and the Action,
  but core must keep working in browsers and Workers too.
- **Reports are untrusted input.** A pull request from a fork controls test names and failure output,
  and can write its own report file. The known XML attacks are:
  - external entities (XXE);
  - entity-expansion bombs;
  - inputs that make scanning take quadratic time;
  - prototype pollution through names that become object keys.
- Reports can be several megabytes. Surefire records retries as sibling elements (`flakyFailure`,
  `rerunFailure`), so the parser must keep document order.
- Core will be published to npm, and `AGENTS.md` says not to add dependencies casually.

Candidates as of 2026-12-03, from the npm registry and the GitHub Advisory Database:

| Package             | Latest (published)  | Runtime deps | Advisories, total (2026) | Weekly downloads | Notes                                                                |
| ------------------- | ------------------- | ------------ | ------------------------ | ---------------- | -------------------------------------------------------------------- |
| `@rgrove/parse-xml` | 5.2.0 (2026-11-12)  | 0            | 0 (0)                    | 297 thousand     | ISC, TypeScript types, ESM; no platform APIs in its build            |
| `fast-xml-parser`   | 5.12.1 (2026-11-13) | 6            | 14 (10)                  | 108 million      | 2026 advisories include entity-limit bypasses and quadratic-time DoS |
| `@xmldom/xmldom`    | 0.9.12 (2026-08-21) | 0            | 23 (20)                  | 92 million       | A full DOM implementation                                            |
| `sax`               | 1.6.1 (2026-07-24)  | 0            | 0 (0)                    | 130 million      | CommonJS; its stream wrapper uses Node's `stream` and `Buffer`       |
| `saxes`             | 6.0.0 (2021-11-07)  | 1            | 0 (0)                    | 165 million      | No release in four years                                             |
| `htmlparser2`       | 12.0.0 (2026-03-20) | 4            | 0 (0)                    | 140 million      | Built for forgiving HTML parsing; XML is a mode                      |

Advisory counts partly reflect scrutiny: `fast-xml-parser` has about 360 times the downloads of
`@rgrove/parse-xml`. Zero advisories is not proof of safety, which is why the decision includes
validation tests.

What reading `@rgrove/parse-xml` 5.2.0 showed:

- Its build references no `require`, `Buffer`, `process`, `TextDecoder` or DOM API.
- It stores attributes in null-prototype objects, so an attribute named `__proto__` can't pollute
  prototypes.
- It never loads external DTDs and never expands custom entities. An undefined entity reference is
  an error unless an option says otherwise.
- Its regexes are single character classes or anchored patterns with no nested quantifiers.
- Its README claims it passes the relevant tests of the W3C XML Conformance Test Suite.
- Its README benchmark parses a 1.1 MB document in about 9 ms.

## Decision

1. **Use `@rgrove/parse-xml`** as core's only XML parser.
2. **Wrap it in one adapter module** in core. Only that module imports the package. It converts the
   parse tree into a small read-only type of our own: element name, attributes, child elements in
   document order, and text. No parse-xml types leak into the rest of core.
3. **Reject any report that contains a DOCTYPE.** None of the formats we target is known to include
   one, and refusing them removes the DTD attack surface entirely. If a real fixture shows a
   framework writing one, revisit this rule.
4. **Keep the library's safe defaults.** Undefined entities stay errors; CDATA is merged into text.
5. **Take a string, not bytes.** The CLI and the Action decode files as UTF-8, which is also the
   only encoding the library supports. They reject a report that declares another encoding, and
   they enforce a size limit before parsing.
6. **Report parse errors as values, not exceptions.** Malformed or truncated reports become a typed
   result that carries the line and column the library reports.
7. **Validate before the dependency lands.** The pull request that adds the generic JUnit parser
   (M1) must include tests showing that the adapter:
   - parses the Vitest JUnit fixture;
   - rejects an entity-expansion bomb and an external-entity reference;
   - finishes within a time bound on adversarial input: unterminated attributes, comments and
     CDATA at the end of a large input, many attributes, deep nesting and very large text;
   - leaves `Object.prototype` untouched after parsing hostile attribute names.

   If any of these fails, we fix it upstream, vendor the library, or supersede this ADR.

## Consequences

- Core gets one small, typed dependency with no dependencies of its own, under a license (ISC)
  compatible with core's MIT.
- The whole document is held in memory as a tree; parsing doesn't stream. That's fine on CI
  machines, and ADR-0002 already keeps parsing off the server. If reports of hundreds of megabytes
  appear, a streaming parser can replace this one behind the same adapter.
- The library has a single maintainer. Because only the adapter imports it and its code is small
  and ISC-licensed, swapping or vendoring it means changing one module.
- Parsing is strict: a truncated report, for example from a crashed test runner, is rejected with a
  line and column rather than half-parsed. The CLI names the file. The Action fails open, as the
  product principles require.
- Reports in encodings other than UTF-8 are not supported.
- Updates arrive through Dependabot with its 7-day cooldown.

## Alternatives considered

- **`fast-xml-parser`.** It's by far the most used, but it has six runtime dependencies, and in 2026
  alone it had ten advisories, several about entity-expansion limits and quadratic-time scanning.
  Its default output groups children by tag name, so sibling order needs a different output shape.
- **`@xmldom/xmldom`.** A full DOM implementation, much more than we need, with 20 advisories in
  2026.
- **`sax`.** It's maintained and dependency-free, but it's CommonJS, and its stream wrapper uses
  Node's `stream` and `Buffer`. Its types come from `@types/sax`, which depends on `@types/node`
  and would bring Node's globals back into core's type check. It also expands custom DTD entities,
  up to configured limits: attack surface we don't need.
- **`saxes`.** Strict and conformance-focused, but there has been no release since November 2021.
- **`htmlparser2`.** It's fast and maintained, but it's built for forgiving HTML parsing and brings
  four dependencies.
- **Write our own parser.** It would need no dependencies and give us full control. But XML has many
  corner cases, and parse-xml already covers them with conformance tests, at a size small enough to
  vendor if it's ever abandoned.
