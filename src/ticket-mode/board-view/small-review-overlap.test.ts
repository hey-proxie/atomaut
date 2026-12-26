// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the runs are values; nothing is read or spawned
/** module: HEY-297 -- a run whose whole overlap is one file of pull requests in review starts beside them */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { overlapHolders, overlapHits, overlapWait } from "./overlap-hold.ts";
import { waitNote } from "./pull-status-and-notes.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";
import type { HoldCase } from "./small-review-overlap.types.ts";

const urlOf = (number: number): string => `https://github.com/hey-proxie/atomaut/pull/${number}`;

/** A run finished with pull request `number` open, which changes `files`, keyed `OLD` for number 1 and `OLDER` for another; `over` replaces fields. */
const inReview = (number: number, files: readonly string[], over: Record<string, unknown> = {}): ViewEntry =>
  ({ ticket: { key: number === 1 ? "OLD" : "OLDER" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "atomaut", url: urlOf(number) }] }, pullStates: { [urlOf(number)]: "open" }, pullFiles: { [urlOf(number)]: files }, ...over }) as unknown as ViewEntry;

const queuedOn = (...paths: string[]): ViewEntry => ({ ticket: { key: "NEW" }, projectRepo: "atomaut", phase: "queued", paths: paths.map((path) => `atomaut:${path}`) }) as unknown as ViewEntry;

test("HEY-297: one shared file of a pull request in review holds nothing: no wait, no card line, no holder for the wait cycles or the idle fill", () => {
  const entries = [inReview(1, ["src/a.ts", "src/other.ts"]), queuedOn("src/a.ts", "src/b.ts")];
  assert.equal(overlapWait(entries[1], entries), null);
  assert.equal(waitNote(entries[1], entries), null);
  assert.deepEqual([overlapHits(entries[1], entries), overlapHolders(entries[1], entries)], [[], []]);
});

test("HEY-297: two runs in review that share the same one file hold nothing; two different files hold", () => {
  const same = [inReview(1, ["src/a.ts"]), inReview(2, ["src/a.ts"]), queuedOn("src/a.ts", "src/b.ts")];
  assert.equal(overlapWait(same[2], same), null);
  const different = [inReview(1, ["src/a.ts"]), inReview(2, ["src/b.ts"]), queuedOn("src/a.ts", "src/b.ts")];
  assert.equal(overlapWait(different[2], different)?.key, "OLD");
});

test("HEY-297: a file of the same name in two repositories is two files", () => {
  const lab = "https://github.com/hey-proxie/lab/pull/3";
  const holder = inReview(1, ["src/a.ts"], { outcome: { kind: "ready-pr", prs: [{ repo: "atomaut", url: urlOf(1) }, { repo: "lab", url: lab }] }, pullStates: {}, pullFiles: { [urlOf(1)]: ["src/a.ts"], [lab]: ["src/a.ts"] } });
  const waiting = { ...queuedOn(), paths: ["atomaut:src/a.ts", "lab:src/a.ts"] };
  assert.equal(overlapWait(waiting, [holder, waiting])?.key, "OLD");
});

const HOLDS: readonly HoldCase[] = [
  { name: "two shared files", holder: inReview(1, ["src/a.ts", "src/b.ts"]), paths: ["src/a.ts", "src/b.ts"] },
  { name: "a shared folder", holder: inReview(1, ["x.ts"], { paths: ["atomaut:src/"] }), paths: ["src/"] },
  { name: "a list cut short", holder: inReview(1, ["src/a.ts", ""]), paths: ["src/a.ts"] },
  { name: "a list not read", holder: inReview(1, [], { pullFiles: undefined, paths: ["atomaut:src/a.ts"] }), paths: ["src/a.ts"] },
  { name: "a holder at work", holder: inReview(1, ["src/a.ts"], { phase: "running" }), paths: ["src/a.ts"] },
  { name: "a round queued on the pull request", holder: inReview(1, ["src/a.ts"], { phase: "queued", review: [{ repo: "atomaut", url: urlOf(1) }] }), paths: ["src/a.ts"] },
];

testEach("HEY-297: what still holds a run that overlaps another", HOLDS, ({ holder, paths }) => {
  const entries = [holder, queuedOn(...paths)];
  assert.equal(overlapWait(entries[1], entries)?.key, "OLD");
});
