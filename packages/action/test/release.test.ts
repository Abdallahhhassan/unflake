import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../release.mjs", import.meta.url));

// The developer's own Git settings (signing, hooks, line endings) mustn't matter.
const env = {
  ...process.env,
  // Git itself understands this path on Windows too.
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

interface Result {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const start = (command: string, args: readonly string[], cwd: string): Promise<Result> =>
  new Promise((resolve) => {
    const child = execFile(command, args, { cwd, env }, (_error, stdout, stderr) =>
      resolve({ status: child.exitCode, stdout, stderr }),
    );
  });

/** A repository in `directory`, and the commands the tests run there. */
const repository = (directory: string) => ({
  git: async (...args: string[]): Promise<string> => {
    const { status, stdout, stderr } = await start("git", args, directory);
    if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
    return stdout.trimEnd();
  },
  write: async (path: string, text: string): Promise<void> => {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), text);
  },
  release: (version: string) => start(process.execPath, [script, version], directory),
  path: (path: string) => join(directory, path),
});

let root = "";
let copies = 0;

/** A new copy of the template, so that tests can run at the same time. */
async function newRepository() {
  const directory = join(root, `copy-${++copies}`);
  await cp(join(root, "template"), directory, { recursive: true });
  return repository(directory);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "unflake-release-test-"));
  const { git, write } = repository(join(root, "template"));
  await write(".gitignore", "dist/\n");
  await write("LICENSE", "MIT\n");
  await write("README.md", "source only\n");
  await write("packages/action/action.yml", "name: Unflake\n");
  await git("init", "--quiet", "--initial-branch=main", "--template=");
  await git("add", ".");
  await git("commit", "--quiet", "--message=source");
  // CRLF: the release must hold the exact bytes that were built.
  await write("packages/action/dist/index.mjs", "built 1\r\n");
  await write("packages/action/dist/THIRD_PARTY_LICENSES.txt", "ISC\n");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

// The tests mostly wait for Git, which is slow to start on Windows, so they run together.
describe.concurrent("release.mjs", { timeout: 30_000 }, () => {
  it("tags a commit with only the Action's files, naming its source", async ({ expect }) => {
    const { git, release } = await newRepository();
    const source = await git("rev-parse", "main");
    const result = await release("0.1.0");

    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(await git("rev-parse", "v0.1.0", "v0")).toBe(result.stdout.repeat(2).trimEnd());
    expect(await git("log", "--format=%B", "v0.1.0")).toBe(
      `release: Unflake Action v0.1.0\n\nBuilt from ${source}.`,
    );
    expect((await git("ls-tree", "-r", "--name-only", "v0.1.0")).split("\n")).toEqual([
      "LICENSE",
      "action.yml",
      "dist/THIRD_PARTY_LICENSES.txt",
      "dist/index.mjs",
    ]);
    expect(await git("rev-parse", "v0.1.0:dist/index.mjs")).toBe(
      await git("hash-object", "--no-filters", "packages/action/dist/index.mjs"),
    );
  });

  it("leaves the branch, the index and the working tree alone", async ({ expect }) => {
    const { git, release } = await newRepository();
    const source = await git("rev-parse", "main");
    await release("0.1.0");
    expect(await git("rev-parse", "HEAD")).toBe(source);
    expect(await git("status", "--porcelain")).toBe("");
  });

  it("moves the major tag to each newer release and keeps old versions", async ({ expect }) => {
    const { git, release, write } = await newRepository();
    const first = (await release("0.1.0")).stdout.trim();
    await write("packages/action/dist/index.mjs", "built 2\n");
    // Compared as numbers: as text, 0.10.0 sorts before 0.2.0.
    await release("0.2.0");
    const latest = (await release("0.10.0")).stdout.trim();

    expect(latest).toMatch(/^[0-9a-f]{40}$/);
    expect(await git("rev-parse", "v0", "v0.10.0", "v0.1.0")).toBe(
      `${latest}\n${latest}\n${first}`,
    );
  });

  it("releases a new major without moving the old one", async ({ expect }) => {
    const { git, release } = await newRepository();
    const first = (await release("0.1.0")).stdout.trim();
    const second = (await release("1.0.0")).stdout.trim();
    expect(await git("rev-parse", "v0", "v1")).toBe(`${first}\n${second}`);
  });

  it.each(["0.2.0", "0.1.9"])("refuses %s after 0.2.0", async (version) => {
    const { git, release } = await newRepository();
    await release("0.2.0");
    const before = await git("show-ref", "--tags");
    const result = await release(version);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("v0.2.0 is already released");
    expect(await git("show-ref", "--tags")).toBe(before);
  });

  it("refuses when the source has uncommitted changes", async ({ expect }) => {
    const { git, release, write } = await newRepository();
    await write("packages/action/action.yml", "name: Edited\n");
    const result = await release("0.1.0");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("uncommitted changes");
    expect(await git("tag", "--list")).toBe("");
  });

  it("tags nothing when the bundle wasn't built", async ({ expect }) => {
    const { git, release, path } = await newRepository();
    await rm(path("packages/action/dist"), { recursive: true });
    expect((await release("0.1.0")).status).toBe(1);
    expect(await git("tag", "--list")).toBe("");
  });

  // Outside any repository: a bad version is refused before Git is involved at all.
  it.each(["", "v0.1.0", "0.1", "0.1.0-beta.1", "00.1.0", "0.1.0\n", "--help"])(
    "refuses %j as a version",
    async (version) => {
      const result = await repository(root).release(version);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("isn't a version like 0.1.0");
    },
  );
});
