import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { AttemptOutcome } from "../src/index.js";
import { parseJunitXml, parseVitestJunit } from "../src/index.js";

const repoRoot = "/repo";

/** Text that is valid in XML 1.0 and needs escaping: markup characters, quotes, spaces. */
const xmlText = fc.stringMatching(/^[\w .,:;!?'"&<>/()[\]{}+*=-]{0,16}$/);

const escapeXml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const childArb = fc.constantFrom("failure", "error", "skipped", "system-out", "properties");

const testcaseArb = fc.record({
  name: xmlText,
  classname: fc.option(xmlText, { nil: undefined }),
  children: fc.uniqueArray(childArb, { maxLength: 3 }),
});
type TestcaseCase = typeof testcaseArb extends fc.Arbitrary<infer T> ? T : never;

interface SuiteCase {
  readonly testcases: readonly TestcaseCase[];
  readonly suites: readonly SuiteCase[];
}

/** A suite holding testcases and up to `depth` levels of nested suites. */
const suiteOf = (depth: number): fc.Arbitrary<SuiteCase> =>
  fc.record({
    testcases: fc.array(testcaseArb, { maxLength: 4 }),
    suites: depth === 0 ? fc.constant([]) : fc.array(suiteOf(depth - 1), { maxLength: 2 }),
  });
const suiteArb = suiteOf(2);

const testcaseXml = ({ name, classname, children }: TestcaseCase) => {
  const classnameAttribute = classname === undefined ? "" : ` classname="${escapeXml(classname)}"`;
  const body = children.map((child) => `<${child}/>`).join("");
  return `<testcase name="${escapeXml(name)}"${classnameAttribute}>${body}</testcase>`;
};
const suiteXml = (suite: SuiteCase): string =>
  `<testsuite>${suite.testcases.map(testcaseXml).join("")}${suite.suites.map(suiteXml).join("")}</testsuite>`;
const reportXml = (suites: readonly SuiteCase[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><testsuites>${suites.map(suiteXml).join("")}</testsuites>`;

/** Testcases in document order: a suite's own testcases come before its nested suites. */
const testcasesOf = (suite: SuiteCase): TestcaseCase[] => [
  ...suite.testcases,
  ...suite.suites.flatMap(testcasesOf),
];

function expectedOutcome(children: readonly string[]): AttemptOutcome {
  if (children.includes("error")) return "errored";
  if (children.includes("failure")) return "failed";
  if (children.includes("skipped")) return "skipped";
  return "passed";
}

const reportArb = fc.array(suiteArb, { maxLength: 3 });

describe("parseJunitXml properties", () => {
  it("returns a value for any input and never throws", () => {
    const anyText = fc.oneof(
      fc.string(),
      xmlText.map((text) => `<testsuites>${text}</testsuites>`),
      reportArb.map(reportXml).map((text) => text.slice(0, Math.floor(text.length / 2))),
    );
    fc.assert(
      fc.property(anyText, (text) => {
        expect(typeof parseJunitXml(text, { repoRoot }).ok).toBe("boolean");
      }),
    );
  });

  it("gives one result per testcase, in document order, with its identity and outcome", () => {
    fc.assert(
      fc.property(reportArb, (suites) => {
        const result = parseJunitXml(reportXml(suites), { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));

        const expected = suites.flatMap(testcasesOf).map(({ name, classname, children }) => ({
          identity: {
            framework: "junit",
            suite: classname === undefined || classname === "" ? [] : [classname],
            name,
          },
          attempts: [{ outcome: expectedOutcome(children) }],
        }));
        expect(result.report.tests).toEqual(expected);
      }),
    );
  });
});

describe("parseVitestJunit properties", () => {
  // Vitest joins non-empty titles with " > ". Titles that can't run into the separator (no " >"
  // or "> " in them) come back out as the same suite path and name; others are ambiguous, as
  // the fixtures README notes.
  const title = xmlText.filter(
    (text) => text !== "" && !text.includes(" >") && !text.includes("> "),
  );

  it("splits any joined suite path back into the suite and the name", () => {
    fc.assert(
      fc.property(fc.array(title, { maxLength: 4 }), title, (suite, name) => {
        const joined = escapeXml([...suite, name].join(" > "));
        const xml = `<testsuite><testcase classname="a.test.ts" name="${joined}"/></testsuite>`;
        const result = parseVitestJunit(xml, { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));

        expect(result.report.tests.map((test) => test.identity)).toEqual([
          { framework: "vitest", file: "a.test.ts", suite, name },
        ]);
      }),
    );
  });
});
