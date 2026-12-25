// Turns a built Action into a release commit and tags, without pushing anything
// (docs/adr/0009-release-the-action-as-a-bundle.md). The "Release Action" workflow runs it:
//
//   node packages/action/release.mjs 0.1.0
//
// The commit holds only what a workflow downloads, and has no parent. Its message names the commit
// it was built from, so anyone can check that out, build, and compare. It gets the tag v0.1.0, and
// v0 moves to it.
import { execFileSync } from "node:child_process";

const git = (args, input) => execFileSync("git", args, { encoding: "utf8", input }).trimEnd();

const parse = (version) =>
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)?.slice(1).map(Number);
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const [version = ""] = process.argv.slice(2);
const wanted = parse(version);
if (!wanted) fail(`"${version}" isn't a version like 0.1.0`);
const major = `v${wanted[0]}`;

const [root, source] = git(["rev-parse", "--show-toplevel", "HEAD"]).split("\n");
process.chdir(root);

// The release names its source commit, so the two must match.
if (git(["status", "--porcelain", "--untracked-files=no"]) !== "") {
  fail("there are uncommitted changes");
}
// The major tag must never move back to an older release.
const newer = git(["tag", "--list", `${major}.*`])
  .split("\n")
  .find((tag) => {
    const released = parse(tag.slice(1));
    return released && compare(released, wanted) >= 0;
  });
if (newer) fail(`${newer} is already released, so ${version} is too low`);

const [license, manifest, bundle, thirdParty] = git([
  "hash-object",
  "-w",
  "--no-filters",
  "LICENSE",
  "packages/action/action.yml",
  "packages/action/dist/index.mjs",
  "packages/action/dist/THIRD_PARTY_LICENSES.txt",
]).split("\n");
const dist = tree({
  "index.mjs": `100644 blob ${bundle}`,
  "THIRD_PARTY_LICENSES.txt": `100644 blob ${thirdParty}`,
});
const files = tree({
  LICENSE: `100644 blob ${license}`,
  "action.yml": `100644 blob ${manifest}`,
  dist: `040000 tree ${dist}`,
});
const message = `release: Unflake Action v${version}\n\nBuilt from ${source}.\n`;
const commit = git(["commit-tree", files], message);

// Both tags or neither. "create" also refuses if the version's tag has appeared since.
git(
  ["update-ref", "--stdin"],
  `create refs/tags/v${version} ${commit}\nupdate refs/tags/${major} ${commit}\n`,
);
process.stdout.write(`${commit}\n`);

function tree(entries) {
  const lines = Object.entries(entries).map(([name, object]) => `${object}\t${name}\n`);
  return git(["mktree"], lines.join(""));
}

function fail(reason) {
  process.stderr.write(`Can't release: ${reason}.\n`);
  process.exit(1);
}
