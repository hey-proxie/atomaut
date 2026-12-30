/**
 * The scratch directory this file makes must be removed when it exits, because a leftover entry made a merge-queue run eject an unrelated pull request.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { linearHistory, memoryClone } from "../dora/clone-git-memory.ts";
import type { MemoryCloneState } from "../dora/clone-git-memory.types.ts";
import { cloneWithoutTags } from "../dora/clone-retry-fixture.ts";
import type { ReleaseWindow,Repository } from "../dora/index.types.ts";
import { removeAll, temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { githubReaders, tagReleasesFrom } from "./dora.ts";
import { readRepository } from "./dora/repository-reading.ts";
import type { PlacedRelease, ReadTagsInput } from "./dora-budget-spent-is-not-a-timeout.types.ts";
const MIN_TAGS = 100;
const TAGS = 120;
const MS_PER_MINUTE = 60_000;
const NOW = Date.parse("2026-10-06T00:00:00Z");
const FIRST_RELEASE_AT = Date.parse("2026-10-05T00:00:00Z");
const SHA = "0123456789012345678901234567890123456789";
const PARENT = "9876543210987654321098765432109876543210";
const REPOSITORY = { repo: "a11ign/frequent", release: { kind: "tag" as const }, releasablePaths: ["src/"] };

const scratch = temporaryDirectoryForFile("dora-budget-");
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
  const read = host.rows.commitAndParentsTextOf;
  host.rows.commitAndParentsTextOf = (request) => { asked.push(request.ref); return read(request); };
  substituteCodeHost(host);
  return { asked };
}

test("the fixture is a repository that releases on every merge: at least 100 tags, each of them a call of its own when no clone answers", () => {
  assert.ok(TAGS >= MIN_TAGS);
  const { asked } = frequentRepository(TAGS);
  const reading = readRepository({ repository: REPOSITORY, readers: githubReaders, now: NOW, clones: { clones: {} } });
  assert.equal(reading.status, "read");
  assert.deepEqual(asked, releaseRows(TAGS).map((row) => row.tag_name), "the commit of every tag is asked of the code host, once, in the order the releases are listed");
});

test("a `null` node in the merged pull requests fails the read by name: the figures are `unknown`, never counted without it", () => {
  const host = createFakeCodeHost();
  const listed = [{ number: 1, mergedAt: new Date(FIRST_RELEASE_AT).toISOString() }, null] as Record<string, unknown>[];
  host.rows.readMergedPullRequests = () => listed;
  substituteCodeHost(host);
  assert.throws(() => githubReaders.mergedPrs(REPOSITORY, { since: null }), /^NotAnObjectError: position 1 of the merged pull requests of a11ign\/frequent holds no object/);
});

const chain = Array.from({ length: TAGS }, (_, index) => (index + 1).toString(16).padStart(40, "0"));

/** The stand-in's clone of the history with a tag `v<i>` at each commit. */
const tagged = (): MemoryCloneState => ({ ...linearHistory(chain), tags: new Map(chain.map((commit, index) => [`v${index}`, commit])), fetches: [] });
const declared = (state: MemoryCloneState) => ({ clones: { frequent: "/clones/frequent" }, open: () => memoryClone(state) });

/**
 * `readRepository` over the fixture's tags with `commitOf` standing for `gh api .../commits/<tag>`; returns what that was asked for and the commits the releases ended up with.
 * @param given the clones to read from and the release rows to list
 * @param given.clones the clones by repository, as `readRepository` takes them
 * @param given.rows the releases to list, one per tag; defaults to every tag
 */
function readTags({ clones, rows = releaseRows(TAGS) }: ReadTagsInput) {
  const asked: string[] = [];
  let placed: PlacedRelease[] = [];
  const readers = {
    releases: (repository: Repository, window: ReleaseWindow) => {
      const listed = tagReleasesFrom({ rows, repository, since: window.since, commits: { commitOf: (_repository: string, ref: string) => { asked.push(ref); return SHA; }, tagCommit: window.tagCommit } });
      placed = listed.map((release) => ({ id: release.id, commit: release.commit }));
      return listed;
    },
    mergedPrs: () => [],
    regressions: () => [],
    range: () => null,
  };
  const reading = readRepository({ repository: REPOSITORY, readers, now: NOW, clones });
  return { asked, placed, reading };
}

test("POSITIVE CONTROL: with no clone declared every tag is a call of its own to the injected reader", () => {
  const { asked, placed } = readTags({ clones: { clones: {} } });
  assert.equal(asked.length, TAGS);
  assert.ok(placed.every((release) => release.commit === SHA));
});

test("with a clone declared N tags resolve to their commits with the injected reader called ZERO times, the annotated ones peeled to the commit", () => {
  const { asked, placed, reading } = readTags({ clones: declared(tagged()) });
  assert.deepEqual(asked, []);
  assert.deepEqual(placed.map((release) => release.commit), chain);
  assert.equal(reading.status, "read");
  assert.equal(reading.deploymentFrequency.value, TAGS);
});

test("a clone that holds the history but none of the tags fetches them once, and still makes no call per tag", () => {
  const state: MemoryCloneState = { ...linearHistory(chain), fetches: [], origin: tagged() };
  const { asked, placed } = readTags({ clones: declared(state) });
  assert.deepEqual(asked, []);
  assert.deepEqual(placed.map((release) => release.commit), chain);
  assert.deepEqual(state.fetches, ["fetch"]);
});

test("a tag the clone does NOT hold, even after the fetch, is asked of GitHub: that tag only", () => {
  const rows = [...releaseRows(TAGS), { tag_name: "v-only-on-github", published_at: new Date(FIRST_RELEASE_AT + TAGS * MS_PER_MINUTE).toISOString(), draft: false }];
  const { asked, placed } = readTags({ clones: declared(tagged()), rows });
  assert.deepEqual(asked, ["v-only-on-github"]);
  assert.equal(placed.find((release) => release.id === "v-only-on-github")?.commit, SHA);
  assert.deepEqual(placed.slice(0, TAGS).map((release) => release.commit), chain);
});

test("a directory that cannot be removed does not stop the others, and is named in a failure thrown at the end", () => {
  const made = new Set([join(scratch, "stuck-a"), join(scratch, "stuck-b"), join(scratch, "stuck-c")]);
  for (const directory of made) mkdirSync(directory);
  const stuck = join(scratch, "stuck-b");
  const remove = (directory: string) => { if (directory === stuck) throw Object.assign(new Error("busy"), { code: "ENOTEMPTY" }); rmdirSync(directory); };
  assert.throws(() => removeAll(made, remove), (error: Error) => error.message.includes(`${stuck}: ENOTEMPTY`) && !error.message.includes("stuck-a"));
  assert.ok(!existsSync(join(scratch, "stuck-a")) && !existsSync(join(scratch, "stuck-c")), "the directories either side of the stuck one are removed");
  assert.deepEqual([...made], [stuck], "only the one that failed stays registered, for the exit fallback");
  removeAll(made);
  assert.ok(!existsSync(stuck));
});

test("a clone that fails any other way, or fails with the removal twice, is thrown as it is, and the removal is tried at most twice", () => {
  let calls = 0;
  const denied = () => {
    calls += 1;
    throw Object.assign(new Error("Command failed\nfatal: repository not found"), { stderr: Buffer.from("fatal: repository not found\n") });
  };
  assert.throws(() => cloneWithoutTags(scratch, join(scratch, "denied"), denied), /repository not found/);
  assert.equal(calls, 1, "the control: a failure that is not the removal is not made again");
  calls = 0;
  const removedTwice = () => {
    calls += 1;
    throw Object.assign(new Error("Command failed\nfatal: failed to copy file to 'x': No such file or directory"), { stderr: Buffer.from("fatal: failed to copy file to 'x': No such file or directory\n") });
  };
  assert.throws(() => cloneWithoutTags(scratch, join(scratch, "twice"), removedTwice), /No such file or directory/);
  assert.equal(calls, 2);
});
