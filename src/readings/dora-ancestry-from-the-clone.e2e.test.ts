// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the readers are injected, and the clones are throwaway git repositories in a temporary directory (a11ign/a11ign#4690)
/**
 * The same reading on real clones, so the whole path from a declared clone to a lead time is run once; the decisions are in `dora-ancestry-from-the-clone.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { buildHistory } from "../dora/clone-history-fixture.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { readRepository } from "./dora.ts";
import type { UntypedFixture } from "./index.types.ts";
import type { ReadAncestryInput } from "./dora-ancestry-from-the-clone.e2e.types.ts";

const MIN_RELEASES = 150;
const RELEASES = 160;
const MS_PER_MINUTE = 60_000;
const SHIPS_AFTER_MS = 30_000;
const SHIPS_AFTER_MINUTES = 0.5;
const NOW = Date.parse("2026-10-07T00:00:00Z");
const FIRST_RELEASE_AT = Date.parse("2026-09-30T00:00:00Z");
const REPOSITORY = { repo: "a11ign/frequent", release: { kind: "tag" as const }, releasablePaths: ["src/"] };

/** A linear history of `RELEASES` commits, and a clone holding all of it but the newest, fetched by sha with no `origin` to fetch the rest from. */
const repositories = copiedRepository("dora-clone-", (root) => {
  const full = join(root, "full");
  const chain = buildHistory(full, Array.from({ length: RELEASES }, () => ({})));
  const short = join(root, "short");
  fixtureGit(root, "init", "-q", short);
  fixtureGit(short, "fetch", "-q", full, chain[RELEASES - 2]);
  return { full, short, chain };
});

const minute = (index: number) => FIRST_RELEASE_AT + index * MS_PER_MINUTE;
const releaseOf = (commit: string, index: number) => ({ id: `v${index}`, publishedAt: new Date(minute(index)).toISOString(), commit, deprecated: false });
const changeOf = (commit: string, index: number) => ({ number: index, mergedAt: new Date(minute(index) - SHIPS_AFTER_MS).toISOString(), mergeCommit: commit, paths: [`src/${index}.mjs`] });
const releasesOf = (chain: string[]) => chain.map(releaseOf);
const changesOf = (chain: string[]) => chain.slice(1).map((commit, offset) => changeOf(commit, offset + 1));
/** The last three releases and the changes in them: enough for a read that has to ask of each release. */
const NEWEST = 3;

function read({ clone, releases, merged, calls }: ReadAncestryInput) {
  const range = () => { calls.push("range"); throw new Error("the range reader must not be asked when the clone answers"); };
  const readers = { releases: () => releases, mergedPrs: () => merged, regressions: () => [], range } as UntypedFixture;
  return readRepository({ repository: REPOSITORY as UntypedFixture, readers, now: NOW, clones: { clones: { frequent: clone } } }) as UntypedFixture;
}

test("the fixture is a repository that releases on every merge: at least 150 releases, a change in each, in a real clone", () => {
  const { full, chain } = repositories();
  assert.ok(releasesOf(chain).length >= MIN_RELEASES);
  assert.ok(changesOf(chain).length >= MIN_RELEASES);
  assert.equal(fixtureGit(full, "rev-list", "--count", "HEAD").trim(), String(RELEASES));
});

test("END TO END: a real clone places every change, and the range reader is never called", () => {
  const { full, chain } = repositories();
  const calls: string[] = [];
  const reading = read({ clone: full, releases: releasesOf(chain), merged: changesOf(chain), calls });
  assert.deepEqual([reading.leadTime.changes, reading.leadTime.unreleased, reading.leadTime.medianMinutes, reading.ancestry], [RELEASES - 1, 0, SHIPS_AFTER_MINUTES, "clone"]);
  assert.deepEqual(calls, []);
});

test("END TO END: a real release cut from side history is `diverged` in the clone, so the change reads unreleased", () => {
  const { full, chain } = repositories();
  const tree = fixtureGit(full, "rev-parse", `${chain[5]}^{tree}`).trim();
  const side = fixtureGit(full, "commit-tree", tree, "-p", chain[5], "-m", "a side release").trim();
  const calls: string[] = [];
  const reading = read({ clone: full, releases: [releaseOf(side, 60)], merged: [changeOf(chain[51], 51)], calls });
  assert.equal(reading.leadTime.unreleased, 1);
  assert.deepEqual(calls, []);
});

test("END TO END: a real clone that lacks the newest commit says so, after its failed fetch", () => {
  const { short, chain } = repositories();
  const reading = read({ clone: short, releases: releasesOf(chain).slice(-NEWEST), merged: changesOf(chain).slice(-NEWEST), calls: [] });
  assert.match(reading.ancestry, new RegExp(String.raw`^github compare \(the clone of frequent lacks ${chain[RELEASES - 1].slice(0, 8)} and the fetch of its tags failed`));
});
