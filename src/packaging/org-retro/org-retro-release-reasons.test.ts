// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `org-retro.ts` is a pure reader of journal lines; nothing here reaches `gh`
import { test } from "node:test";
import assert from "node:assert/strict";
import { RELEASE_REASON_KINDS, releaseStats } from "../../org-retro/journal-stats-and-verdicts.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";

const SOURCE = moduleSource("claims/claim-stall.types.ts");
const UNION = /export type ReleaseRequest = \{[^}]*?why: ((?:"[a-z-]+"(?: \| )?)+),/.exec(SOURCE);
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
const REASONS = UNION === null ? [] : UNION[1].matchAll(/"([a-z-]+)"/g).map((m) => m[1]).toArray();
const VOIDING = ["stalled", "gone"];

test("the parsed union is the six reasons the row names (positive control)", () => {
  assert.deepEqual([...REASONS].toSorted(compareCodeUnits), ["blocked", "closed", "gone", "merged", "stalled", "wait"]);
});

test("every reason in the union is classified, and nothing is classified that is not in it", () => {
  assert.deepEqual(REASONS.filter((why) => RELEASE_REASON_KINDS[why] === undefined), []);
  assert.deepEqual(Object.keys(RELEASE_REASON_KINDS).filter((why) => !REASONS.includes(why)), []);
});

test("a journal with one RELEASED line per reason yields exactly the stall reasons as voidings", () => {
  const lines = REASONS.map((why, i) => ({ at: i, message: `RELEASED #${i + 1} (worker-${i + 1}, ${why})` }));
  const stats = releaseStats(lines);
  assert.deepEqual(Object.keys(stats.byReason).toSorted(compareCodeUnits), [...VOIDING].toSorted(compareCodeUnits));
  assert.equal(stats.voided, VOIDING.length);
  assert.deepEqual(Object.keys(stats.otherReleases).toSorted(compareCodeUnits), ["blocked", "closed", "wait"]);
});

test("a stalled line counts 1, and a declared wait, a block or a closed row counts none", () => {
  assert.equal(releaseStats([{ at: 0, message: "RELEASED #7 (worker-7, stalled)" }]).voided, 1);
  const quiet = ["blocked", "closed", "wait", "merged"].map((why) => ({ at: 0, message: `RELEASED #7 (worker-7, ${why})` }));
  assert.equal(releaseStats(quiet).voided, 0);
});

test("a reason nobody classified is a voiding, including one named like an inherited property", () => {
  for (const why of ["teleported", "constructor", "toString", "__proto__"]) assertCountedAsVoiding(why);
});

function assertCountedAsVoiding(why: string): void {
  const stats = releaseStats([{ at: 0, message: `RELEASED #9 (worker-9, ${why})` }]);
  assert.equal(stats.voided, 1, why);
  assert.deepEqual(stats.otherReleases, {}, why);
}
