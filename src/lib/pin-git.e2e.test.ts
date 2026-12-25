// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a throwaway repository in a temporary directory, and this checkout read; nothing here reaches `gh`
/**
 * THE CONTRACT of the pin ratchet's stand-in git: one list of cases, run against `pinGitCli` over a real repository and against `memoryPinGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_ROOT } from "../packaging/copied-tool-fixture.ts";
import { copiedRepository } from "./copied-repository-fixture.ts";
import { fixtureGit } from "./git-fixture.ts";
import { MemoryRepository } from "./memory-repository.test.support.ts";
import { memoryPinGit } from "./pin-git-memory.test.support.ts";
import { pinGitCli, type PinGit } from "./pin-git.ts";
import { judgePin, TOOL_REPO_ENV } from "./pin-ratchet.ts";
import { tmpDir } from "./tmp-fixture.ts";

/** A repository whose `main` (also `origin/main`) holds `a`, `b` and `gone`, on a branch `next` that edits `a`, adds `added` and removes `gone`, with `b` edited and not committed, and `loose` untracked. */
type World = { dir: string; base: string; head: string; git: PinGit };

const write = (dir: string, path: string, text: string): void => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
};

const BASE: [string, string][] = [["pop/a", "a\n"], ["pop/b", "b\n"], ["pop/gone", "gone\n"], [".gitignore", "*.log\n"]];

const real = copiedRepository("pin-git-contract-", (dir) => {
  fixtureGit(dir, "init", "-q", "-b", "main");
  for (const [path, text] of BASE) write(dir, path, text);
  const commit = (message: string) => {
    fixtureGit(dir, "add", "-A");
    fixtureGit(dir, "commit", "-q", "-m", message);
    return fixtureGit(dir, "rev-parse", "HEAD").trim();
  };
  const base = commit("base");
  fixtureGit(dir, "update-ref", "refs/remotes/origin/main", base);
  fixtureGit(dir, "checkout", "-q", "-b", "next");
  changeTree(dir);
  const head = commit("next");
  leaveUncommitted(dir);
  return { dir, base, head };
});

function memory(): World {
  const dir = tmpDir("pin-git-memory-");
  const repository = new MemoryRepository(dir);
  for (const [path, text] of BASE.filter(([path]) => path !== ".gitignore")) write(dir, path, text);
  const base = repository.commit("base");
  repository.refs.set("origin/main", base);
  repository.branch("next");
  changeTree(dir);
  const head = repository.commit("next");
  leaveUncommitted(dir);
  return { dir, base, head, git: memoryPinGit(repository) };
}

function changeTree(dir: string): void {
  write(dir, "pop/a", "a changed\n");
  write(dir, "pop/added", "added\n");
  rmSync(join(dir, "pop/gone"));
}

function leaveUncommitted(dir: string): void {
  write(dir, "pop/b", "b changed\n");
  write(dir, "pop/loose", "loose\n");
}

const worlds: [string, () => World][] = [["git", () => ({ ...real(), git: pinGitCli })], ["memory", memory]];

for (const [name, world] of worlds) casesFor(name, world);

function casesFor(name: string, world: () => World): void {
  test(`${name}: the top level is the repository's, from inside it too`, () => {
    const { dir, git } = world();
    assert.deepEqual([git.topLevelOf(dir), git.topLevelOf(join(dir, "pop"))].map((top) => realpathSync(top)), [realpathSync(dir), realpathSync(dir)]);
  });
  test(`${name}: a folder that is no repository throws`, () => assert.throws(() => world().git.topLevelOf(tmpDir("pin-git-outside-")), /not a git repository/));
  test(`${name}: a commit is named by HEAD, by its first parent, and an unknown ref throws`, () => {
    const { dir, base, head, git } = world();
    assert.deepEqual([git.commitOf(dir, "HEAD"), git.commitOf(dir, "HEAD^1"), git.commitOf(dir, base)], [head, base, base]);
    assert.throws(() => git.commitOf(dir, "no-such-ref"));
  });
  test(`${name}: the merge base with origin/main is where HEAD left it`, () => {
    const { dir, base, git } = world();
    assert.equal(git.mergeBaseWithOriginMain(dir), base);
  });
  test(`${name}: the changed paths are the committed and uncommitted ones, with their letters, and not the untracked`, () => {
    const { dir, base, git } = world();
    assert.deepEqual(git.changedPaths(dir, base).map(({ status, path }) => `${status} ${path}`).sort(), ["A pop/added", "D pop/gone", "M pop/a", "M pop/b"]);
    assert.throws(() => git.changedPaths(dir, "no-such-ref"));
  });
  test(`${name}: the untracked files are those git does not track`, () => {
    const { dir, git } = world();
    assert.deepEqual(git.untracked(dir), ["pop/loose"]);
  });
  test(`${name}: what is extracted is the paths as they were at the ref`, () => assertExtracts(world()));
}

function assertExtracts({ dir, base, git }: World): void {
  const into = tmpDir("pin-git-extract-");
  git.extract(into, { repo: dir, ref: base, paths: ["pop"] });
  assert.equal(readFileSync(join(into, "pop/a"), "utf8"), "a\n");
  assert.equal(readFileSync(join(into, "pop/gone"), "utf8"), "gone\n");
  assert.equal(existsSync(join(into, "pop/added")), false);
  assert.equal(existsSync(join(into, ".gitignore")), false, "only the paths asked for");
  assert.throws(() => git.extract(into, { repo: dir, ref: base, paths: ["no-such-path"] }));
}

test("#3245: the tool's real tree, under the environment this run was given, reads a base in `gate` (and prints which form ran elsewhere)", () => {
  const found = judgePin({ repo: TOOL_ROOT, paths: ["src"], scan: () => [], current: [], declared: [] });
  console.log(`# pin-ratchet judged: ${found.judged}`);
  if (process.env.GITHUB_ACTIONS === "true") assert.match(found.judged, /^as a ratchet against /, `${TOOL_REPO_ENV}=${process.env[TOOL_REPO_ENV] ?? "(unset)"}`);
});
