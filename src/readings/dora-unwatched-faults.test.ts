// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the readers and the clone are stand-ins; nothing here reaches `gh`
/**
 * Faults planted in the reading that no test caught: each would have changed a figure and looked right.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixOf } from "../dora/github-readers.ts";
import { cloneReader } from "../dora/clone-ancestry.ts";
import { linearHistory, memoryClone } from "../dora/clone-git-memory.ts";
import type { MemoryCloneState } from "../dora/clone-git-memory.types.ts";
import { deploymentFrequency } from "../dora/metric-measures.ts";
import { LOOKBACK_DAYS, readRepository, npmReleasesFrom, tagReleasesFrom } from "./dora.ts";
import type { UntypedFixture } from "./index.types.ts";
import type { ReadFaultsInput } from "./dora-unwatched-faults.types.ts";
const NOW = Date.parse("2026-10-07T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const SINCE = new Date(NOW - LOOKBACK_DAYS * DAY).toISOString();
const REPOSITORY = { repo: "a11ign/frequent", release: { kind: "tag" as const }, releasablePaths: ["src/"] };
const sha = (index: number) => String(index).padStart(40, "0");
const release = (id: string, at: number, commit: string | null) => ({ id, publishedAt: new Date(at).toISOString(), commit, deprecated: false });
const change = (mergedAt: number, paths: string[]) => ({ number: 1, mergedAt: new Date(mergedAt).toISOString(), mergeCommit: sha(1), paths });

const isCounted = (length: number) => read({ releases: [release("v1", NOW - DAY, sha(2))], merged: [change(NOW - 2 * DAY, paths(length))] }).reading.leadTime.changes;
const paths = (length: number) => Array.from({ length }, (_, index) => `docs/${index}.md`);
const closedBy = (name: string, number: number) => ({ number, repository: { name, owner: { login: "a11ign" } } });

function read({ releases, merged }: ReadFaultsInput) {
  const asked: string[] = [];
  const readers = {
    releases: (_repository: UntypedFixture, window: UntypedFixture) => { asked.push(window.since); return releases; },
    mergedPrs: () => merged,
    regressions: () => [],
    range: () => ({ status: "ahead", commits: [sha(2)] }),
  } as UntypedFixture;
  return { reading: readRepository({ repository: REPOSITORY as UntypedFixture, readers, now: NOW, clones: { clones: {} } }) as UntypedFixture, asked };
}

/** A clone of two commits and a merge of them. */
function mergedClone() {
  const state: MemoryCloneState = { ...linearHistory([sha(1), sha(2)]), fetches: [] };
  state.commits.set(sha(3), [sha(1), sha(2)]);
  return cloneReader({ repository: REPOSITORY as UntypedFixture, clones: { clones: { frequent: "/clones/frequent" }, open: () => memoryClone(state) } });
}

test("a merge commit has no only parent, so a release is never placed by one side of it", () => {
  assert.equal(mergedClone().parentOf(sha(3)), null);
  assert.equal(mergedClone().parentOf(sha(2)), sha(1), "control: an ordinary commit has one");
});

test("ancestry that GitHub answered even once is not reported as read from the clone", () => {
  const clone = mergedClone();
  clone.range({ base: sha(1), head: sha(2) });
  clone.fellBack(() => null);
  assert.match(clone.source(), /^github compare .*the clone answered 1 range\)$/);
});

test("a release in the window with no commit, before the one that answers, makes the lead time unknown", () => {
  const releases = [release("v1", NOW - 2 * DAY, null), release("v2", NOW - DAY, sha(2))];
  const { reading } = read({ releases, merged: [change(NOW - 3 * DAY, ["src/a.ts"])] });
  assert.equal(reading.leadTime, null);
  assert.match(reading.reasons.leadTime, /could not be read/);
});

test("the releases are asked since exactly the window's days before now", () => {
  assert.deepEqual(read({ releases: [], merged: [] }).asked, [SINCE]);
});

test("the deployment window is today and the days before it, the window's length in all", () => {
  const at = (back: number) => ({ ...release(`v${back}`, NOW - back * DAY, sha(1)), at: NOW - back * DAY });
  const { releases, perDay } = deploymentFrequency({ releases: [at(LOOKBACK_DAYS), at(LOOKBACK_DAYS - 1), at(0)], releasable: [], now: NOW });
  assert.deepEqual(releases.map(({ id }) => id), [`v${LOOKBACK_DAYS - 1}`, "v0"]);
  assert.equal(Object.keys(perDay).length, LOOKBACK_DAYS);
});


test("a file list cut at its page cannot show a change was not releasable, so the change counts", () => {
  assert.deepEqual([isCounted(100), isCounted(99)], [1, 0]);
});

test("a draft release and a name reservation are no releases", () => {
  const rows = [{ tag_name: "v1", published_at: SINCE, draft: false }, { tag_name: "v2", published_at: SINCE, draft: true }];
  assert.deepEqual(tagReleasesFrom({ rows, repository: REPOSITORY as UntypedFixture, since: SINCE, commits: { commitOf: () => sha(1) } }).map(({ id }) => id), ["v1"]);
  const npm = { ...REPOSITORY, release: { kind: "npm" as const, package: "@a11ign/frequent" } };
  const document = { versions: { "0.0.0-reserved.0": {}, "1.0.0": { gitHead: sha(1) } }, time: { "1.0.0": SINCE } };
  assert.deepEqual(npmReleasesFrom({ document, repository: npm as UntypedFixture, since: SINCE, commits: { commitOf: () => null, attestedCommit: () => null } }).map(({ id }) => id), ["1.0.0"]);
});

test("a pull request of another repository that closed a regression row is no fix, though this repository has one of the same number", () => {
  const mergeOf = (_repository: string, number: number) => ({ mergeCommit: { oid: sha(number) }, mergedAt: SINCE });
  assert.deepEqual(fixOf(REPOSITORY.repo, [closedBy("elsewhere", 7)], mergeOf), { fixCommit: null, fixMergedAt: null });
  assert.deepEqual(fixOf(REPOSITORY.repo, [closedBy("elsewhere", 7), closedBy("frequent", 8)], mergeOf), { fixCommit: sha(8), fixMergedAt: SINCE }, "control: this repository's own is the fix");
});
