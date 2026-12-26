// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `dora.ts` reaches `gh` and the npm registry only through the readers this file injects, and the clone is held in memory (a11ign/a11ign#4690)
import { test } from "node:test";
import assert from "node:assert/strict";
import { linearHistory, memoryClone } from "../dora/clone-git-memory.ts";
import type { MemoryCloneState } from "../dora/clone-git-memory.types.ts";
import { readRepository, renderDora } from "./dora.ts";
import type { UntypedFixture } from "./index.types.ts";
import type { RangeArguments } from "./index.types.ts";

const RELEASES = 160;
const MS_PER_MINUTE = 60_000;
const SHIPS_AFTER_MS = 30_000;
const SHIPS_AFTER_MINUTES = 0.5;
const NOW = Date.parse("2026-10-07T00:00:00Z");
const FIRST_RELEASE_AT = Date.parse("2026-09-30T00:00:00Z");
const REPOSITORY = { repo: "a11ign/frequent", release: { kind: "tag" as const }, releasablePaths: ["src/"] };

const chain = Array.from({ length: RELEASES }, (_, index) => (index + 1).toString(16).padStart(40, "0"));
const SIDE = "f".repeat(40);

/**
 * A declared clone at `/clones/<name>` holding what `history` gives: the stand-in answers for it, so no program is started.
 * @param name the clone's directory name
 * @param commits the commits it holds, the newest last
 */
const declared = (name: string, commits: string[] = chain) => {
  const state: MemoryCloneState = { ...linearHistory(commits), fetches: [] };
  state.commits.set(SIDE, [chain[5]]);
  return { clones: { frequent: `/clones/${name}` }, open: () => memoryClone(state) };
};
const cloneDirectory = declared("full");
/** A clone holding the history but for the newest commit, with no `origin` to fetch the rest from. */
const shortDirectory = declared("short", chain.slice(0, -1));
const minute = (index: number) => FIRST_RELEASE_AT + index * MS_PER_MINUTE;
const releases = chain.map((commit, index) => ({ id: `v${index}`, publishedAt: new Date(minute(index)).toISOString(), commit, deprecated: false }));
const merged = chain.slice(1).map((commit, offset) => ({ number: offset + 1, mergedAt: new Date(minute(offset + 1) - SHIPS_AFTER_MS).toISOString(), mergeCommit: commit, paths: [`src/${offset + 1}.mjs`] }));

/**
 * The range reader throws when a test does not hand one in, so a passing reading can only have come from the clone.
 * @param calls the list the reader records its calls in
 * @param range an optional range reader to use instead of the throwing one
 */
const readers = (calls: string[], range?: UntypedFixture) => ({
  releases: () => releases,
  mergedPrs: () => merged,
  regressions: () => [],
  range: range ?? (() => { calls.push("range"); throw new Error("the range reader must not be asked when the clone answers"); }),
}) as UntypedFixture;

const read = (calls: string[], clones: UntypedFixture, range?: UntypedFixture) => readRepository({ repository: REPOSITORY as UntypedFixture, readers: readers(calls, range), now: NOW, clones }) as UntypedFixture;

test("with a clone declared the lead time is a number, from a `range` reader that was never called, and the reading says the clone answered", () => {
  const calls: string[] = [];
  const reading = read(calls, cloneDirectory);
  assert.equal(reading.status, "read");
  assert.equal(reading.reasons.leadTime, undefined);
  assert.equal(reading.leadTime.changes, merged.length);
  assert.equal(reading.leadTime.unreleased, 0);
  assert.equal(reading.leadTime.medianMinutes, SHIPS_AFTER_MINUTES);
  assert.equal(reading.leadTime.maxMinutes, SHIPS_AFTER_MINUTES);
  assert.deepEqual(calls, []);
  assert.equal(reading.ancestry, "clone");
  assert.ok(renderDora({ date: "2026-10-07", now: NOW, repositories: [reading] }).every((line) => !line.includes("Ancestry read from")), "a clone answer needs no caveat");
});

test("POSITIVE CONTROL: the same fixture with no clone declared CALLS the reader, reaches the fallback, and names it", () => {
  const calls: string[] = [];
  const reading = read(calls, { clones: {} }, (_repository: unknown, { base, head }: RangeArguments) => {
    calls.push("range");
    const [from, to] = [chain.indexOf(base), chain.indexOf(head)];
    return { status: "ahead", commits: chain.slice(from + 1, to + 1) };
  });
  assert.ok(calls.length > 0, "the control: the reader was really asked");
  assert.equal(reading.leadTime.medianMinutes, SHIPS_AFTER_MINUTES);
  assert.equal(reading.ancestry, "github compare (no clone is declared for frequent)");
  assert.ok(renderDora({ date: "2026-10-07", now: NOW, repositories: [reading] }).some((line) => line.includes("Ancestry read from github compare (no clone is declared")));
});

test("a clone that LACKS the newest release's commit falls back, says which commit, and still reads the lead time", () => {
  const calls: string[] = [];
  const reading = read(calls, shortDirectory, (_repository: unknown, { base, head }: RangeArguments) => {
    calls.push(head);
    const [from, to] = [chain.indexOf(base), chain.indexOf(head)];
    return { status: "ahead", commits: chain.slice(from + 1, to + 1) };
  });
  assert.ok(calls.includes(chain[RELEASES - 1]), "the control: the reader was asked for the release the clone lacks");
  assert.equal(reading.leadTime.medianMinutes, SHIPS_AFTER_MINUTES);
  assert.match(reading.ancestry, /^github compare \(the clone of frequent lacks .* and the fetch of its tags failed/);
  assert.match(reading.ancestry, new RegExp(chain[RELEASES - 1].slice(0, 8)));
});

test("a change merged after the only release is unreleased, answered by the clone (the reader is never called)", () => {
  const calls: string[] = [];
  const reading = readRepository({
    repository: REPOSITORY as UntypedFixture, now: NOW, clones: cloneDirectory,
    readers: { ...readers(calls), releases: () => [{ ...releases[10] }], mergedPrs: () => [merged[50]] } as UntypedFixture,
  }) as UntypedFixture;
  assert.equal(reading.leadTime.unreleased, 1, "a change merged after the only release is unreleased, read from the clone");
  assert.deepEqual(calls, []);
});

test("a release cut from history that does NOT contain the change is `diverged` in the clone, so the change reads unreleased and is never counted as shipped", () => {
  const calls: string[] = [];
  const reading = readRepository({
    repository: REPOSITORY as UntypedFixture, now: NOW, clones: cloneDirectory,
    readers: { ...readers(calls), releases: () => [{ id: "side", publishedAt: new Date(minute(60)).toISOString(), commit: SIDE, deprecated: false }], mergedPrs: () => [merged[50]] } as UntypedFixture,
  }) as UntypedFixture;
  assert.equal(reading.leadTime.unreleased, 1);
  assert.deepEqual(calls, []);
});
