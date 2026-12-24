// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the DORA reader runs on the fake code host's world and the clone is a throwaway git repository in a temporary directory; nothing here starts `gh` (a11ign/agent-org#754; A11-160, step 8)
/**
 * The scratch directory this file makes must be removed when it exits, because a leftover entry made a merge-queue run eject an unrelated pull request.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { removeAll, tmpDirForFile } from "./lib/tmp-fixture.ts";
import { githubReaders, readRepository, tagReleasesFrom } from "./dora.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";

type Any = any;

const MIN_TAGS = 100;
const TAGS = 120;
const MS_PER_MINUTE = 60_000;
const NOW = Date.parse("2026-10-06T00:00:00Z");
const FIRST_RELEASE_AT = Date.parse("2026-10-05T00:00:00Z");
const SHA = "0123456789012345678901234567890123456789";
const PARENT = "9876543210987654321098765432109876543210";
const REPOSITORY = { repo: "a11ign/frequent", release: { kind: "tag" as const }, releasablePaths: ["src/"] };

const scratch = tmpDirForFile("dora-budget-");
const releaseRows = (count: number) => Array.from({ length: count }, (_, index) => ({ tag_name: `v${index}`, published_at: new Date(FIRST_RELEASE_AT + index * MS_PER_MINUTE).toISOString(), draft: false }));

afterEach(() => forgetActivation());

/**
 * The fake code host in place with `tags` published releases of `REPOSITORY`, each tag a commit of its own; `asked` is every ref the code host was asked the commit of.
 * @param tags how many releases to publish
 */
function frequentRepository(tags: number) {
  const host = createFakeCodeHost();
  const dora = host.rowsWorld.reports.dora;
  dora.releases.set(REPOSITORY.repo, releaseRows(tags));
  dora.issuesEnabled.set(REPOSITORY.repo, false);
  for (let index = 0; index < tags; index += 1) dora.commits.set(`${REPOSITORY.repo}@v${index}`, { sha: SHA, parents: [PARENT] });
  const asked: string[] = [];
  const read = host.rows!.commitAndParentsTextOf;
  host.rows!.commitAndParentsTextOf = (request) => { asked.push(request.ref); return read(request); };
  substituteCodeHost(host);
  return { asked };
}

test("the fixture is a repository that releases on every merge: at least 100 tags, each of them a call of its own when no clone answers", () => {
  assert.ok(TAGS >= MIN_TAGS);
  const { asked } = frequentRepository(TAGS);
  const reading = readRepository({ repository: REPOSITORY as Any, readers: githubReaders, now: NOW, clones: { clones: {} } }) as Any;
  assert.equal(reading.status, "read");
  assert.deepEqual(asked, releaseRows(TAGS).map((row) => row.tag_name), "the commit of every tag is asked of the code host, once, in the order the releases are listed");
});

const gitEnv = sandboxGitEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" });
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: gitEnv }).trim();

/** A linear history of `TAGS` empty commits in a real repository, a tag `v<i>` at each: the even ones lightweight, the odd ones annotated (a tag OBJECT, whose commit is the peeled one). */
const cloneDir = join(scratch, "full");
execFileSync("git", ["init", "-q", cloneDir], { env: sandboxGitEnv() });
git(cloneDir, "config", "user.email", "t@example.invalid");
git(cloneDir, "config", "user.name", "t");
const chain: string[] = [];
for (let index = 0; index < TAGS; index += 1) {
  chain.push(commitEmpty(index));
  tagCommit(index);
}

function commitEmpty(index: number): string {
  git(cloneDir, "commit", "-q", "--allow-empty", "-m", `c${index}`);
  return git(cloneDir, "rev-parse", "HEAD");
}

function tagCommit(index: number): void {
  if (index % 2 === 0) git(cloneDir, "tag", `v${index}`);
  else git(cloneDir, "tag", "-a", "-m", `v${index}`, `v${index}`);
}
/**
 * The directory can be removed while git writes it, so a clone that fails only that way is made again once; any other failure, or a second one, is thrown as it is.
 * @param from the full clone the history is copied from
 * @param to the directory the clone is made in
 * @param clone makes the clone; the default runs `git clone --no-tags`
 */
function cloneWithoutTags(from: string, to: string, clone: (from: string, to: string) => void = (src, dst) => execFileSync("git", ["clone", "-q", "--no-tags", src, dst], { env: sandboxGitEnv(), stdio: ["ignore", "ignore", "pipe"] })): void {
  for (let attempt = 1; ; attempt += 1) {
    rmSync(to, { recursive: true, force: true });
    try { clone(from, to); return; } catch (error) {
      rethrowUnlessRetryable(attempt, error);
    }
  }
}

/**
 * Rethrows `error` unless `attempt` is still under the retry budget and the clone directory was removed under git -- the only retry `retryAfterRemovedClone` allows.
 * @param attempt the clone's attempt number, counted from 1
 * @param error what the clone threw
 */
function rethrowUnlessRetryable(attempt: number, error: unknown): void {
  if (!retryAfterRemovedClone({ attempt, error })) throw error;
}

function retryAfterRemovedClone({ attempt, error }: { attempt: number; error: unknown }): boolean {
  const removedUnderIt = /failed to copy file to .*: No such file or directory/.test(String((error as { stderr?: unknown }).stderr ?? error));
  return attempt < 2 && removedUnderIt;
}

/** A clone that has the history and none of the tags, with the full one as its `origin`: the first tag asked fetches them. */
const bareDir = join(scratch, "no-tags");
cloneWithoutTags(cloneDir, bareDir);

/**
 * `readRepository` over the fixture's tags with `commitOf` standing for `gh api .../commits/<tag>`; returns what that was asked for and the commits the releases ended up with.
 * @param given the clones to read from and the release rows to list
 * @param given.clones the clones by repository, as `readRepository` takes them
 * @param given.rows the releases to list, one per tag; defaults to every tag
 */
function readTags({ clones, rows = releaseRows(TAGS) }: { clones: Record<string, string>; rows?: Any[] }) {
  const asked: string[] = [];
  let placed: { id: string, commit: string | null }[] = [];
  const readers = {
    releases: (repository: Any, window: Any) => {
      const listed = tagReleasesFrom({ rows, repository, since: window.since, commits: { commitOf: (_repo: string, ref: string) => { asked.push(ref); return SHA; }, tagCommit: window.tagCommit } });
      placed = listed.map((release) => ({ id: release.id, commit: release.commit }));
      return listed;
    },
    mergedPrs: () => [],
    regressions: () => [],
    range: () => null,
  } as Any;
  const reading = readRepository({ repository: REPOSITORY as Any, readers, now: NOW, clones: { clones } }) as Any;
  return { asked, placed, reading };
}

test("the fixture holds at least 100 tags, half of them annotated, in a real clone", () => {
  assert.ok(TAGS >= MIN_TAGS);
  assert.equal(git(cloneDir, "tag", "--list").split("\n").length, TAGS);
  assert.equal(git(cloneDir, "cat-file", "-t", "v1"), "tag");
  assert.equal(git(cloneDir, "cat-file", "-t", "v0"), "commit");
});

test("POSITIVE CONTROL: with no clone declared every tag is a call of its own to the injected reader", () => {
  const { asked, placed } = readTags({ clones: {} });
  assert.equal(asked.length, TAGS);
  assert.ok(placed.every((release) => release.commit === SHA));
});

test("with a clone declared N tags resolve to their commits with the injected reader called ZERO times, the annotated ones peeled to the commit", () => {
  const { asked, placed, reading } = readTags({ clones: { frequent: cloneDir } });
  assert.deepEqual(asked, []);
  assert.deepEqual(placed.map((release) => release.commit), chain);
  assert.equal(reading.status, "read");
  assert.equal(reading.deploymentFrequency.value, TAGS);
});

test("a clone that holds the history but none of the tags fetches them once, and still makes no call per tag", () => {
  assert.equal(git(bareDir, "tag", "--list"), "", "the control: the clone really has no tags before");
  const { asked, placed } = readTags({ clones: { frequent: bareDir } });
  assert.deepEqual(asked, []);
  assert.deepEqual(placed.map((release) => release.commit), chain);
});

test("a tag the clone does NOT hold, even after the fetch, is asked of GitHub: that tag only", () => {
  const rows = [...releaseRows(TAGS), { tag_name: "v-only-on-github", published_at: new Date(FIRST_RELEASE_AT + TAGS * MS_PER_MINUTE).toISOString(), draft: false }];
  const { asked, placed } = readTags({ clones: { frequent: cloneDir }, rows });
  assert.deepEqual(asked, ["v-only-on-github"]);
  assert.equal(placed.find((release) => release.id === "v-only-on-github")?.commit, SHA);
  assert.deepEqual(placed.slice(0, TAGS).map((release) => release.commit), chain);
});

const FIXTURE = fileURLToPath(new URL("./lib/tmp-fixture.ts", import.meta.url));

/**
 * A child that makes a `tmpDirForFile` directory with a file in it and exits through `process.exit`, so the helper's `after` never gets to run. Returns the directory it made.
 * @param name the child script's name, without its extension
 * @param options the child's options
 * @param options.exitFallback whether the child keeps the helper's exit fallback
 */
function childMakingADirectory(name: string, { exitFallback }: { exitFallback: boolean }): string {
  const script = join(scratch, `${name}.ts`);
  writeFileSync(script, `import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDirForFile } from ${JSON.stringify(FIXTURE)};
const dir = tmpDirForFile("fixture-exit-");
writeFileSync(join(dir, "kept"), "1");
console.log(dir);
${exitFallback ? "" : "process.removeAllListeners('exit');"}
process.exit(0);
`);
  const out = execFileSync("node", [script], { env: { ...sandboxGitEnv(), PATH: process.env.PATH, TMPDIR: scratch }, encoding: "utf8" });
  return out.trim();
}

test("a fork that exits before the helper's `after` runs still has its directory removed, and with the exit fallback taken away the same child leaves it (the positive control)", () => {
  const left = childMakingADirectory("without-fallback", { exitFallback: false });
  assert.ok(existsSync(join(left, "kept")), "the control: a child whose `after` never runs and has no exit fallback leaves its directory");
  const removed = childMakingADirectory("with-fallback", { exitFallback: true });
  assert.ok(!existsSync(removed), `${removed} is still there after its process exited`);
});

test("a directory that cannot be removed does not stop the others, and is named in a failure thrown at the end", () => {
  const made = new Set([join(scratch, "stuck-a"), join(scratch, "stuck-b"), join(scratch, "stuck-c")]);
  for (const dir of made) mkdirSync(dir);
  const stuck = join(scratch, "stuck-b");
  const remove = (dir: string) => { if (dir === stuck) throw Object.assign(new Error("busy"), { code: "ENOTEMPTY" }); execFileSync("rmdir", [dir]); };
  assert.throws(() => removeAll(made, remove), (error: Error) => error.message.includes(`${stuck}: ENOTEMPTY`) && !error.message.includes("stuck-a"));
  assert.ok(!existsSync(join(scratch, "stuck-a")) && !existsSync(join(scratch, "stuck-c")), "the directories either side of the stuck one are removed");
  assert.deepEqual([...made], [stuck], "only the one that failed stays registered, for the exit fallback");
  removeAll(made);
  assert.ok(!existsSync(stuck));
});

test("a clone whose directory is removed while git writes it is made again once, and the second clone is the whole history", () => {
  const made = join(scratch, "removed-while-written");
  let calls = 0;
  cloneWithoutTags(cloneDir, made, (src, dst) => {
    calls += 1;
    if (calls > 1) {
      execFileSync("git", ["clone", "-q", "--no-tags", src, dst], { env: sandboxGitEnv() });
      return;
    }
    mkdirSync(join(dst, ".git", "objects", "64"), { recursive: true });
    throw Object.assign(new Error("Command failed"), { stderr: Buffer.from(`fatal: failed to copy file to '${dst}/.git/objects/64/2165ec9c474d50279dd78b9ae0e6b2a18bbe16': No such file or directory\n`) });
  });
  assert.equal(calls, 2, "the removal is made good with one more clone");
  assert.equal(git(made, "rev-parse", "HEAD"), chain[TAGS - 1]);
  assert.equal(git(made, "tag", "--list"), "", "--no-tags: the clone holds none of the tags");
});

test("a clone that fails any other way, or fails with the removal twice, is thrown as it is, and the removal is tried at most twice", () => {
  let calls = 0;
  const denied = () => {
    calls += 1;
    throw Object.assign(new Error("Command failed\nfatal: repository not found"), { stderr: Buffer.from("fatal: repository not found\n") });
  };
  assert.throws(() => cloneWithoutTags(cloneDir, join(scratch, "denied"), denied), /repository not found/);
  assert.equal(calls, 1, "the control: a failure that is not the removal is not made again");
  calls = 0;
  const removedTwice = () => {
    calls += 1;
    throw Object.assign(new Error("Command failed\nfatal: failed to copy file to 'x': No such file or directory"), { stderr: Buffer.from("fatal: failed to copy file to 'x': No such file or directory\n") });
  };
  assert.throws(() => cloneWithoutTags(cloneDir, join(scratch, "twice"), removedTwice), /No such file or directory/);
  assert.equal(calls, 2);
});
