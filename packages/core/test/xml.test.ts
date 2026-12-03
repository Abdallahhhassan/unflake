import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ParseError } from "../src/index.js";
import { parseXmlDocument, type XmlElement } from "../src/parsers/xml.js";

function rootOf(text: string): XmlElement {
  const result = parseXmlDocument(text);
  if (!result.ok) throw new Error(`Expected a document, got ${JSON.stringify(result.error)}`);
  return result.root;
}

function errorOf(text: string): ParseError {
  const result = parseXmlDocument(text);
  if (result.ok) throw new Error("Expected a parse error, got a document");
  return result.error;
}

describe("parseXmlDocument", () => {
  it("parses the Vitest JUnit fixture", () => {
    const fixture = readFileSync(
      new URL("../../../fixtures/reports/vitest/basic.junit.xml", import.meta.url),
      "utf8",
    );
    const root = rootOf(fixture);
    expect(root.name).toBe("testsuites");
    expect(root.attributes.get("tests")).toBe("8");
    const [suite] = root.children;
    expect(suite?.children.map((testcase) => testcase.attributes.get("name"))).toEqual([
      "checkout > applies a percentage coupon",
      "checkout > rejects an expired coupon",
      "checkout > supports gift cards",
      "checkout > charges the card under load",
      "tax > currencies > rounds half-even for JPY",
      "payments > settles after two timeouts",
      "payments > reconciles the ledger",
      "payments > refunds to an expired card",
    ]);
  });

  it("keeps child elements in document order and merges text and CDATA", () => {
    const root = rootOf('<a x="1"><b/>one<!-- c --><![CDATA[<two>]]><?pi x?><d/>&lt;3&#33;</a>');
    expect(root).toEqual({
      name: "a",
      attributes: new Map([["x", "1"]]),
      children: [
        { name: "b", attributes: new Map(), children: [], text: "" },
        { name: "d", attributes: new Map(), children: [], text: "" },
      ],
      text: "one<two><3!",
    });
  });

  it("reports a syntax error with its line and column, without an excerpt of the input", () => {
    // The library points just past the start tag that was never closed.
    expect(errorOf("<testsuites>\n  <testsuite>\n")).toEqual({
      kind: "syntax",
      message: "Missing end tag for element testsuite",
      line: 2,
      column: 14,
    });
  });

  it.each([
    ["an empty document", ""],
    ["text with no element", "not xml"],
    ["two root elements", "<a/><b/>"],
    ["a mismatched end tag", "<a></b>"],
  ])("rejects %s as a syntax error", (_label, text) => {
    expect(errorOf(text)).toMatchObject({ kind: "syntax" });
  });

  it("throws on a programming error instead of reporting a syntax error", () => {
    expect(() => parseXmlDocument(42 as unknown as string)).toThrow(TypeError);
  });
});

// The checks ADR-0006 requires before @rgrove/parse-xml may parse untrusted reports.
describe("parseXmlDocument on hostile input (ADR-0006)", () => {
  it("rejects an entity-expansion bomb without expanding it", () => {
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<lolz>&lol3;</lolz>`;
    expect(errorOf(bomb)).toMatchObject({ kind: "syntax" });
  });

  it("rejects an external-entity reference without loading it", () => {
    const xxe = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>';
    expect(errorOf(xxe)).toMatchObject({ kind: "syntax" });
  });

  it.each([
    ["an external DTD", '<!DOCTYPE foo SYSTEM "https://example.com/evil.dtd"><foo/>'],
    ["an internal subset", "<!DOCTYPE foo [<!ELEMENT foo ANY>]><foo/>"],
    ["a bare DOCTYPE", "<!DOCTYPE testsuites><testsuites/>"],
  ])("rejects any DOCTYPE: %s", (_label, text) => {
    expect(errorOf(text)).toEqual({ kind: "doctype" });
  });

  it.each([
    ["CDATA", "<failure><![CDATA[<!DOCTYPE html><html></html>]]></failure>"],
    ["escaped text", "<failure>&lt;!DOCTYPE html&gt;</failure>"],
    ["an attribute", '<failure message="&lt;!DOCTYPE html&gt;"/>'],
  ])("accepts a DOCTYPE that is only failure output in %s", (_label, text) => {
    expect(rootOf(text).name).toBe("failure");
  });

  it("keeps hostile attribute names as plain keys and leaves Object.prototype alone", () => {
    const before = Object.getOwnPropertyNames(Object.prototype);
    const root = rootOf(
      '<a __proto__="polluted" constructor="c" toString="t" hasOwnProperty="h"/>',
    );
    expect([...root.attributes.keys()]).toEqual([
      "__proto__",
      "constructor",
      "toString",
      "hasOwnProperty",
    ]);
    expect(root.attributes.get("__proto__")).toBe("polluted");
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  // About 1 MB each: well above real reports per element, and enough that quadratic scanning
  // would take minutes. Linear parsing takes milliseconds to a few hundred; the bound leaves
  // room for slow CI machines without letting a quadratic case through.
  const size = 1_000_000;
  const boundMs = 3_000;
  const x = "x".repeat(size);

  it.each([
    ["an unterminated attribute", `<a b="${x}`],
    ["an unterminated comment", `<a><!--${x}`],
    ["unterminated CDATA", `<a><![CDATA[${x}`],
    ["an unterminated processing instruction", `<a><?pi ${x}`],
    ["an unterminated start tag", `<a${" ".repeat(size)}`],
    ["an unterminated attribute name", `<a ${"b".repeat(size)}`],
    [
      "many attributes",
      `<a ${Array.from({ length: size / 10 }, (_, i) => `a${i}="1"`).join(" ")}/>`,
    ],
    ["deep nesting", `${"<a>".repeat(size / 3)}${"</a>".repeat(size / 3)}`],
    ["very large text", `<a>${x}${x}${x}</a>`],
    ["many elements", `<a>${"<b c='1'/>".repeat(size / 10)}</a>`],
  ])("finishes quickly on %s", (_label, text) => {
    const start = performance.now();
    const result = parseXmlDocument(text);
    expect(performance.now() - start).toBeLessThan(boundMs);
    expect(typeof result.ok).toBe("boolean");
  });

  it("rejects nesting deeper than 256 elements instead of overflowing the stack", () => {
    expect(errorOf(`${"<a>".repeat(300)}${"</a>".repeat(300)}`)).toMatchObject({
      kind: "syntax",
      message: expect.stringContaining("Maximum element depth"),
    });
  });
});
