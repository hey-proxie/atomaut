// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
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

const plainReview = (said: string) => review(said, "The suite covers the happy path.");

const atLines = (lines: string) => findingKeys(review(`Blocker: the launcher is optional (\`src/release.ts:${lines}\`).`));

test("HEY-83: the findings of a review that labels no blocker are the lines that name a file and line, not its sections, its met rows or what the acceptance run said", () => {
  assert.deepEqual(findingLines(review("The retry never ends at `src/retry.ts:40`.", "Prose with no place.")), ["The retry never ends at `src/retry.ts:40`."]);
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
  const movedBlocker = BLOCKER.replace(":16-20", ":31");
  assert.deepEqual(findingKeys(review(movedBlocker)), first);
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
  const onceReview = review(BLOCKER);
  assert.equal(spentFindingNote(once, finding(onceReview)), null);
  const twice = countedFindings(once, finding(review(BLOCKER)));
  const twiceReview = review(BLOCKER);
  assert.equal(spentFindingNote(twice, finding(twiceReview)), `The reviewer has blocked ${URL} on the same finding through 2 rounds: the board stopped. Respond to review starts another.\n\n> ${BLOCKER}`);
  const anotherReview = review("Blocker: another (`src/c.ts:1`).");
  assert.equal(spentFindingNote(twice, finding(anotherReview)), null);
});

test("HEY-83: a quoted finding starts with the review's opening line and is cut with an ellipsis", () => {
  assert.equal(quotedFinding(review(BLOCKER)), `> **Review of #1 at \`70414d3d\`, by reviewer: not convinced — the launcher is optional.**\n> ${BLOCKER}`);
  const long = quotedFinding(review(`Blocker: ${"x".repeat(2 * QUOTED_FINDING_CHARS)}`));
  assert.equal(long.length, QUOTED_FINDING_CHARS);
  assert.ok(long.endsWith("…"));
});

test("HEY-83: a deferred row the reviewer says blocks nothing, and a met row that opens on such a word, are no findings", () => {
  const excused = "| The page loads | ticket's after-merge check | deferred by the ticket; treated as After merge, not a blocker |";
  const met = "| Missing files are named | `src/a.test.ts` | met |";
  assert.deepEqual(findingLines(review(excused, met, BLOCKER)), [BLOCKER]);
});

test("HEY-83: a blocker's finding is the label's line, not a line that only cites a file", () => {
  assert.deepEqual(findingLines(review(BLOCKER, "The suite covers `src/a.test.ts:4`.")), [BLOCKER]);
});

test("HEY-83: reviews that mark no finding are the same one only when they say the same, not when they share a stock sentence", () => {
  assert.equal(findingKeys(plainReview("The bundle is too big.")).length, 1);
  assert.deepEqual(findingKeys(plainReview("The bundle is too big.")), findingKeys(plainReview("The bundle is too big.")));
  assert.notDeepEqual(findingKeys(plainReview("The bundle is too big.")), findingKeys(plainReview("The retry never ends.")));
});

test("HEY-83: every line number a finding cites may move", () => {
  assert.deepEqual(atLines("16-20,38,52"), atLines("17-21, 39,53"));
});

test("HEY-83: a finding reported as resolved is none, and one hard-fixed or fixed only in part is one", () => {
  const resolved = ["Prior blocker: the doctor is edited — now **fixed**.", "Prior blocker: the guide is edited — resolved."];
  const standing = ["Blocker: the path is hard-fixed (`src/a.ts:1`).", "Prior blocker: the retry — fixed for one case, still present for the other."];
  assert.deepEqual(findingLines(review(...resolved, ...standing)), standing);
});
