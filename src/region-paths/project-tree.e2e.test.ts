/**
 * THE CONTRACT OF `project-tree.test.support.ts`: one list of cases, asked of a real repository and of the in-memory tree, so the stand-in cannot drift from git.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { directoryReservations, slashlessDirectoryEntries, trackedTopLevelDirectories } from "../specs/region-paths.ts";
import type { FolderRead } from "./project-tree.e2e.test.types.ts";
import { standInProjectTree } from "./project-tree.test.support.ts";
import type { ProjectTree } from "./project-tree.test.support.types.ts";
import { rootFilesOnMain } from "./root-file-reading.ts";

const TRACKED = ["README.md", "package.json", "docs/a.md", "src/deep/b.ts"];
const SCRATCH = mkdtempSync(join(tmpdir(), "project-tree-contract-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const git = (cwd: string, ...arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...arguments_], { cwd, env: sandboxGitEnvironment(), stdio: "pipe" });

function realRepository(name: string, { committed }: ProjectTree): string {
  const root = join(SCRATCH, name);
  for (const path of TRACKED) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "x\n");
  }
  git(root, "init", "--quiet");
  git(root, "add", "-A");
  if (committed) git(root, "commit", "--quiet", "-m", "one");
  return root;
}

/**
 * What the two readers say of the tree at `checkout`.
 * @param checkout the repository asked about
 */
const answers = (checkout: string) => {
  const root = rootFilesOnMain({ repoRoot: checkout });
  return { files: [...root.files].toSorted(compareCodeUnits), source: root.source, dirs: trackedTopLevelDirectories({ checkout }) };
};

const CASES = [
  { name: "a committed tree with no origin/main answers from HEAD", tree: { tracked: TRACKED, committed: true },
    want: { files: ["README.md", "package.json"], source: null as string | null, dirs: ["docs", "src"] } },
  { name: "a tree with no commit answers its tracked directories and no root file", tree: { tracked: TRACKED, committed: false },
    want: { files: [] as string[], source: null as string | null, dirs: ["docs", "src"] } },
];

test("real git answers the two listings as the cases say", () => {
  for (const one of CASES) assertCase(realRepository(one.tree.committed ? "committed" : "unborn", one.tree), one, one.tree.committed ? "HEAD" : null);
});

/**
 * Stands the case's tree in and holds it to the same answer.
 * @param one the case
 */
function assertInMemory(one: (typeof CASES)[number]): void {
  standInProjectTree(one.tree);
  assertCase(join(SCRATCH, `memory-${one.tree.committed}`), one, one.tree.committed ? "HEAD" : null);
}

/**
 * Holds one case to what the readers say at `checkout`; only the real repository has a ref to name, so the source is judged apart.
 * @param checkout the repository asked about
 * @param expected the case
 * @param expected.name the case's name
 * @param expected.want its answer
 * @param source the ref that should have answered the root listing
 */
function assertCase(checkout: string, { name, want }: (typeof CASES)[number], source: string | null): void {
  const got = answers(checkout);
  assert.deepEqual({ ...got, source: null }, want, name);
  assert.equal(got.source, source, name);
}

/**
 * Runs `read` with the process in `directory`, which is where the files beneath an entry are counted.
 * @param directory the directory to stand in
 * @param read what to ask from there
 */
function standingIn<Answer>(directory: string, read: FolderRead<Answer>): Answer {
  const before = process.cwd();
  process.chdir(directory);
  return readThenReturn(before, read);
}

function readThenReturn<Answer>(directory: string, read: FolderRead<Answer>): Answer {
  try {
    return read();
  } finally {
    process.chdir(directory);
  }
}

test("real git counts the files beneath a Region's folder in the process's directory, and answers 0 where it cannot", () => {
  const body = "## Region\n\n```\ndocs/\nsrc/deep\n```\n";
  const inside = realRepository("counted", { tracked: TRACKED, committed: false });
  assert.deepEqual(standingIn(inside, () => directoryReservations(body)), [{ entry: "docs/", files: 1 }]);
  assert.deepEqual(standingIn(inside, () => slashlessDirectoryEntries(body)), ["src/deep"]);
  assert.deepEqual(standingIn(SCRATCH, () => directoryReservations(body)), [{ entry: "docs/", files: 0 }]);
});

test("the in-memory tree answers the same cases", () => {
  for (const one of CASES) assertInMemory(one);
});
