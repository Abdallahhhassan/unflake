import { describe, expect, it } from "vitest";
import {
  annotation,
  escapeData,
  escapeProperty,
  group,
  outputLines,
  verbatim,
} from "../src/runner.js";

describe("workflow commands", () => {
  it("keeps a message on one line", () => {
    expect(escapeData("100% done\r\n::set-env name=X::1")).toBe(
      "100%25 done%0D%0A::set-env name=X::1",
    );
  });

  it("escapes separators in properties", () => {
    expect(escapeProperty("a: b, c%\n")).toBe("a%3A b%2C c%25%0A");
  });

  it("writes annotations", () => {
    expect(annotation("error", "2 failures\nnot quarantined.")).toBe(
      "::error title=Unflake::2 failures%0Anot quarantined.\n",
    );
    expect(annotation("notice", "ok", "Unflake: a, b")).toBe(
      "::notice title=Unflake%3A a%2C b::ok\n",
    );
  });

  it("fences untrusted text so the runner can't execute it", () => {
    expect(verbatim("::add-mask::x\nname", "tok")).toBe(
      "::stop-commands::tok\n::add-mask::x\nname\n::tok::\n",
    );
    expect(verbatim("done\n", "tok")).toBe("::stop-commands::tok\ndone\n::tok::\n");
  });

  it("groups log lines", () => {
    expect(group("Unflake: tests", "a\n")).toBe("::group::Unflake: tests\na\n::endgroup::\n");
  });
});

describe("outputLines", () => {
  it("writes each output in the heredoc form", () => {
    expect(outputLines({ failed: "2", "digest-path": "/tmp/d.json" }, "tok")).toBe(
      "failed<<ghadelimiter_tok\n2\nghadelimiter_tok\n" +
        "digest-path<<ghadelimiter_tok\n/tmp/d.json\nghadelimiter_tok\n",
    );
  });

  it("refuses a value that contains the delimiter", () => {
    expect(() => outputLines({ x: "a\nghadelimiter_tok\nb" }, "tok")).toThrow(/delimiter/);
  });
});
