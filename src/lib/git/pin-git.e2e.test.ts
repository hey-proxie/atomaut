// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a throwaway repository in a temporary directory, and this checkout read; nothing here reaches `gh`
/**
 * THE CONTRACT of the pin ratchet's stand-in git: one list of cases, run against `pinGitCli` over a real repository and against `memoryPinGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_ROOT } from "../../packaging/tool-copy/copied-tool-fixture.ts";
import { copiedRepository } from "../test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "./git-fixture.ts";
import { MemoryRepository } from "./memory-repository.test.support.ts";
import { memoryPinGit } from "./pin-git-memory.test.support.ts";
import { pinGitCli } from "./pin-git.ts";
import type { World, WorldFactory } from "./pin-git.types.ts";
import { judgePin, TOOL_REPO_ENV } from "../test-runs/pin-ratchet.ts";
import { temporaryDirectory } from "../temporary-fixture.ts";

const write = (directory: string, path: string, text: string): void => {
  mkdirSync(join(directory, path, ".."), { recursive: true });
  writeFileSync(join(directory, path), text);
};

const BASE: [string, string][] = [["pop/a", "a\n"], ["pop/b", "b\n"], ["pop/gone", "gone\n"], [".gitignore", "*.log\n"]];

const real = copiedRepository("pin-git-contract-", (directory) => {
  fixtureGit(directory, "init", "-q", "-b", "main");
  for (const [path, text] of BASE) write(directory, path, text);
  const commit = (message: string) => {
    fixtureGit(directory, "add", "-A");
    fixtureGit(directory, "commit", "-q", "-m", message);
    return fixtureGit(directory, "rev-parse", "HEAD").trim();
  };
  const base = commit("base");
  fixtureGit(directory, "update-ref", "refs/remotes/origin/main", base);
  fixtureGit(directory, "checkout", "-q", "-b", "next");
  changeTree(directory);
  const head = commit("next");
  leaveUncommitted(directory);
  return { directory, base, head };
});

function memory(): World {
  const directory = temporaryDirectory("pin-git-memory-");
  const repository = new MemoryRepository(directory);
  const tracked = BASE.filter(([path]) => path !== ".gitignore");
  for (const [path, text] of tracked) write(directory, path, text);
  const base = repository.commit("base");
  repository.refs.set("origin/main", base);
  repository.branch("next");
  changeTree(directory);
  const head = repository.commit("next");
  leaveUncommitted(directory);
  return { directory, base, head, git: memoryPinGit(repository) };
}

function changeTree(directory: string): void {
  write(directory, "pop/a", "a changed\n");
  write(directory, "pop/added", "added\n");
  rmSync(join(directory, "pop/gone"));
}

function leaveUncommitted(directory: string): void {
  write(directory, "pop/b", "b changed\n");
  write(directory, "pop/loose", "loose\n");
}

const worlds: [string, WorldFactory][] = [["git", () => ({ ...real(), git: pinGitCli })], ["memory", memory]];

for (const [name, world] of worlds) casesFor(name, world);

function casesFor(name: string, world: WorldFactory): void {
  test(`${name}: the top level is the repository's, from inside it too`, () => {
    const { directory, git } = world();
    assert.deepEqual([git.topLevelOf(directory), git.topLevelOf(join(directory, "pop"))].map((top) => realpathSync(top)), [realpathSync(directory), realpathSync(directory)]);
  });
  test(`${name}: a folder that is no repository throws`, () => assert.throws(() => world().git.topLevelOf(temporaryDirectory("pin-git-outside-")), /not a git repository/));
  test(`${name}: a commit is named by HEAD, by its first parent, and an unknown ref throws`, () => {
    const { directory, base, head, git } = world();
    assert.deepEqual([git.commitOf(directory, "HEAD"), git.commitOf(directory, "HEAD^1"), git.commitOf(directory, base)], [head, base, base]);
    assert.throws(() => git.commitOf(directory, "no-such-ref"));
  });
  test(`${name}: the merge base with origin/main is where HEAD left it`, () => {
    const { directory, base, git } = world();
    assert.equal(git.mergeBaseWithOriginMain(directory), base);
  });
  test(`${name}: the changed paths are the committed and uncommitted ones, with their letters, and not the untracked`, () => {
    const { directory, base, git } = world();
    assert.deepEqual(git.changedPaths(directory, base).map(({ status, path }) => `${status} ${path}`).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["A pop/added", "D pop/gone", "M pop/a", "M pop/b"]);
    assert.throws(() => git.changedPaths(directory, "no-such-ref"));
  });
  test(`${name}: the untracked files are those git does not track`, () => {
    const { directory, git } = world();
    assert.deepEqual(git.untracked(directory), ["pop/loose"]);
  });
  test(`${name}: what is extracted is the paths as they were at the ref`, () => assertExtracts(world()));
}

function assertExtracts({ directory, base, git }: World): void {
  const into = temporaryDirectory("pin-git-extract-");
  git.extract(into, { repo: directory, ref: base, paths: ["pop"] });
  assert.equal(readFileSync(join(into, "pop/a"), "utf8"), "a\n");
  assert.equal(readFileSync(join(into, "pop/gone"), "utf8"), "gone\n");
  assert.equal(existsSync(join(into, "pop/added")), false);
  assert.equal(existsSync(join(into, ".gitignore")), false, "only the paths asked for");
  assert.throws(() => git.extract(into, { repo: directory, ref: base, paths: ["no-such-path"] }));
}

test("#3245: the tool's real tree, under the environment this run was given, reads a base in `gate` (and prints which form ran elsewhere)", () => {
  const found = judgePin({ repo: TOOL_ROOT, paths: ["src"], scan: () => [], current: [], declared: [] });
  console.log(`# pin-ratchet judged: ${found.judged}`);
  if (process.env.GITHUB_ACTIONS === "true") assert.match(found.judged, /^as a ratchet against /, `${TOOL_REPO_ENV}=${process.env[TOOL_REPO_ENV] ?? "(unset)"}`);
});
