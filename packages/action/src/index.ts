// The Action's entry point, bundled into the file action.yml runs (build.mjs). Everything else is
// imported dynamically, and the bundle keeps that lazy, so that even if its setup code throws the
// Action fails open: it exits as the test step did (docs/adr/0008-github-action.md). The two
// modules imported here import nothing themselves.
import { exitWithoutAnalysis } from "./decide.js";
import { annotation } from "./runner.js";

try {
  const { main } = await import("./main.js");
  process.exitCode = await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stdout.write(
    annotation("warning", `Unflake failed, so it changes nothing: ${message.split("\n", 1)[0]}`),
  );
  process.exitCode = exitWithoutAnalysis(process.env["INPUT_TEST-OUTCOME"]);
}
