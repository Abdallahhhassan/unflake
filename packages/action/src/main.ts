import { randomUUID } from "node:crypto";
import { run } from "./run.js";

/** Runs the Action in the real process. */
export const main = (): Promise<number> =>
  run({
    env: process.env,
    cwd: process.cwd(),
    today: new Date().toISOString().slice(0, 10),
    token: randomUUID(),
    stdout: (text) => {
      process.stdout.write(text);
    },
  });
