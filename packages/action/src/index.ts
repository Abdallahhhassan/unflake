// The Action's entry point (action.yml). Everything that could fail to load, such as a missing
// build of a dependency, is imported dynamically, so that even then the Action fails open: it
// exits as the test step did (docs/adr/0008-github-action.md). The two modules imported here
// import nothing themselves.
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
