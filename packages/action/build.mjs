// Bundles the Action into one file that needs no node_modules, because the runner executes what it
// downloads and installs nothing (docs/adr/0009-release-the-action-as-a-bundle.md).
//
//   node build.mjs [outdir]     default: dist
//
// It writes index.mjs, which action.yml points to, and THIRD_PARTY_LICENSES.txt with the license
// of every package that ended up in the bundle.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = dirname(fileURLToPath(import.meta.url));
const outdir = resolve(root, process.argv[2] ?? "dist");

const bundle = await rolldown({
  input: join(root, "src/index.ts"),
  platform: "node",
  // An import that can't be resolved would only fail on a user's runner, so fail here instead.
  onLog(level, log, handle) {
    if (level === "warn") throw new Error(`${log.code}: ${log.message}`);
    handle(level, log);
  },
});
const { output } = await bundle.generate({
  // One file, dynamic imports included. They stay lazy, which is what lets index.ts fail open.
  codeSplitting: false,
  entryFileNames: "index.mjs",
  format: "esm",
  // Readable on purpose: people can check what runs in their CI.
  minify: false,
});
await bundle.close();

const [chunk, ...others] = output;
if (others.length > 0) throw new Error(`expected one file, got ${output.length}`);
const external = [...chunk.imports, ...chunk.dynamicImports].filter((id) => !isBuiltin(id));
if (external.length > 0) throw new Error(`not bundled: ${external.join(", ")}`);

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await writeFile(join(outdir, "index.mjs"), chunk.code);
await writeFile(join(outdir, "THIRD_PARTY_LICENSES.txt"), await licenses(chunk.moduleIds));

/** The license text of every npm package among the bundled modules, sorted by name. */
async function licenses(moduleIds) {
  const directories = new Set();
  for (const id of moduleIds) {
    // The last node_modules in the path is the one the package itself sits in.
    const found = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id);
    if (found) directories.add(found[1]);
  }
  const sections = [];
  for (const directory of directories) {
    const { name, version, license } = JSON.parse(
      await readFile(join(directory, "package.json"), "utf8"),
    );
    const file = (await readdir(directory)).find((entry) => /^licen[cs]e(\.|$)/i.test(entry));
    if (file === undefined) throw new Error(`${name} has no license file to include`);
    const text = await readFile(join(directory, file), "utf8");
    sections.push(`${name} ${version} (${license})\n\n${text.trim()}\n`);
  }
  return sections.sort().join(`\n${"-".repeat(80)}\n\n`);
}
