// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions over review texts
/** module: HEY-83 -- which lines of a review are its findings, when two reviews state the same one, and the cap on the rounds one finding gets */
import { test } from "node:test";
import assert from "node:assert/strict";
import { countedFindings, findingKeys, findingLines, MAX_ROUNDS_PER_FINDING, QUOTED_FINDING_CHARS, quotedFinding, spentFindingNote } from "./queue-finding-rounds.ts";

const URL = "https://github.com/x/y/pull/1";
const BLOCKER = "Blocker: the launcher is optional (`src/install/release.ts:16-20`).";
const review = (...findings: readonly string[]): string => [
  "**Review of #1 at `70414d3d`, by reviewer: not convinced — the launcher is optional.**",
  "Acceptance: 367/0 in `src/a.test.ts:1`.\nThe literal command failed on this host.",
  "Mutation: changed `src/install/release.ts:3`; 2 red.",
  "## Spec",
  "| Item | Where | Result |\n|---|---|---|\n| Both layouts | `src/a.test.ts` | met |",
  ...findings,
  "```\nBlocker: text of a fenced block\n```",
  "## Standards",
  "No separate duplication or standards finding.",
  "Worst finding by axis: Spec — the launcher; Standards — none.",
  "VERDICT: not convinced",
].join("\n\n");
const finding = (body: string) => [{ url: URL, body }];

test("HEY-83: the findings of a review are its blockers and the lines that name a file and line, not its sections, its met rows or what the acceptance run said", () => {
  assert.deepEqual(findingLines(review(BLOCKER, "The retry never ends at `src/retry.ts:40`.", "Prose with no place.")), [BLOCKER, "The retry never ends at `src/retry.ts:40`."]);
});

test("HEY-83: a row of the table that says an item is not met is a finding", () => {
  const row = "| The no-reinstall case | `src/b.ts` | partial — no test |";
  assert.deepEqual(findingLines(review(row)), [row]);
});

test("HEY-83: a review that marks no finding says it in plain words", () => {
  assert.deepEqual(findingLines("**Review of #1 at `h`, by reviewer: not convinced.**\n\n## Tests and correctness\n\nThe bundle is over the 200 KB limit."), ["The bundle is over the 200 KB limit."]);
});

test("HEY-83: a finding is the same one at another head and line, and when the reviewer says it is still present", () => {
  const first = findingKeys(review(BLOCKER));
  assert.equal(first.length, 1);
  assert.deepEqual(findingKeys(review(BLOCKER.replace(":16-20", ":31"))), first);
  assert.deepEqual(findingKeys(review("Blocker: the launcher is optional at 89b450e5 (`src/install/release.ts`).")), findingKeys(review("Blocker: the launcher is optional at 70414d3d (`src/install/release.ts`).")));
  assert.deepEqual(findingKeys(review("- **Prior blocker:** the launcher is optional (`src/install/release.ts:52`) — still present.")), findingKeys(review("Blocker: the launcher is optional (`src/install/release.ts:9`).")));
  assert.notDeepEqual(findingKeys(review("Blocker: the doctor is edited (`src/install/release.ts:16`).")), first);
});

test("HEY-83: a finding reported as fixed is no finding", () => {
  assert.deepEqual(findingLines(review(BLOCKER, "Prior blocker: the doctor is edited (`src/doctor.ts:1`) — fixed at `89b450e5`.")), [BLOCKER]);
});

test("HEY-83: a finding gets two rounds, and the words that stop the third quote it", () => {
  assert.equal(MAX_ROUNDS_PER_FINDING, 2);
  const once = countedFindings(undefined, [...finding(review(BLOCKER)), ...finding(review(BLOCKER))]);
  assert.deepEqual(Object.values(once), [1], "two reviews that state it start one round of it");
  assert.equal(spentFindingNote(once, finding(review(BLOCKER))), null);
  const twice = countedFindings(once, finding(review(BLOCKER)));
  assert.equal(spentFindingNote(twice, finding(review(BLOCKER))), `The reviewer has blocked ${URL} on the same finding through 2 rounds: the board stopped. Respond to review starts another.\n\n> ${BLOCKER}`);
  assert.equal(spentFindingNote(twice, finding(review("Blocker: another (`src/c.ts:1`)."))), null);
});

test("HEY-83: a quoted finding starts with the review's opening line and is cut with an ellipsis", () => {
  assert.equal(quotedFinding(review(BLOCKER)), `> **Review of #1 at \`70414d3d\`, by reviewer: not convinced — the launcher is optional.**\n> ${BLOCKER}`);
  const long = quotedFinding(review(`Blocker: ${"x".repeat(2 * QUOTED_FINDING_CHARS)}`));
  assert.equal(long.length, QUOTED_FINDING_CHARS);
  assert.ok(long.endsWith("…"));
});
