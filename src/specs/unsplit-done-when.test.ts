/**
 * No test reads the network or the real corpus: the bodies, labels, blocked-by list and clock are fixtures. A Done-when item that waits on a future time, a seat's act or another row's outcome is refused, because no engineer can finish such a row from claim to merge. Waiting data excuses an item only when it is about that item.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createIssueForRow } from "../row-file/roadmap-and-milestone-checks/filing-a-row.ts";
import { unsplitDoneWhenRefusal } from "./unsplit-done-when.ts";
import type { AttemptOutput, RefusedAttempt, RestoreStderr } from "./unsplit-done-when.types.ts";
import { bodyWith, FUTURE, HEAD, kindsOf, NOW, ROW, SEAT } from "./unsplit-done-when/done-when-fixture.ts";
import { doneWhenItems } from "./unsplit-done-when/done-when-items.ts";

function assertRefusedWithSplit(line: string, kind: string, carries: RegExp) {
  assert.deepEqual(kindsOf(bodyWith(line)), [kind], line);
  const refusal = String(unsplitDoneWhenRefusal(bodyWith(line), { now: NOW }));
  assert.match(refusal, /REFUSING to file/, line);
  assert.ok(refusal.includes(`SECOND ROW's Done-when: "${line.replace(/^1\. /, "")}"`), `the refusal gives the second row's Done-when: ${refusal}`);
  assert.match(refusal, carries, `${kind} names the data the second row carries: ${line}`);
  assert.doesNotMatch(refusal, /needs:chairman|BRIEF for the chairman/, `A11-499: the split never asks for the chairman's label: ${line}`);
  assert.match(refusal, /Nothing was filed/);
}

test("1. THE FAILING CASE: each of the three classes is refused, and the refusal OFFERS THE SPLIT (the second row's Done-when and the data it carries)", () => {
  const cases: [string[], string, RegExp][] = [
    [FUTURE, "future-time", /Not-before: /], [SEAT, "seat-act", /answer:<session>/], [ROW, "row-outcome", /--blocked-by \d+/],
  ];
  for (const [lines, kind, carries] of cases) {
    for (const line of lines) {
      assertRefusedWithSplit(line, kind, carries);
    }
  }
  const dateRefusal = String(unsplitDoneWhenRefusal(bodyWith("1. Read it after 2026-10-12."), { now: NOW }));
  assert.match(dateRefusal, /Not-before: 2026-10-12T00:00:00Z/, "an absolute date is carried over as the exact Not-before");
  const rowRefusal = String(unsplitDoneWhenRefusal(bodyWith("1. Once #4438 merges, go."), { now: NOW }));
  assert.match(rowRefusal, /--blocked-by 4438/, "the exact row is named");
});

test("2. CONTROL: a wait that is ALREADY DATA on the row is not refused, per class, and only the data that matches the class counts", () => {
  assert.deepEqual(kindsOf(bodyWith("1. Read it on day 3.", "Not-before: 2026-10-12T19:00:00Z\n")), []);
  assert.deepEqual(kindsOf(bodyWith("1. Read it on day 3.", "Waiting-for: closed #4437\n")), []);
  assert.deepEqual(kindsOf(bodyWith("1. ceo approves the wording."), { labels: ["answer:ceo"] }), []);
  assert.deepEqual(kindsOf(bodyWith("1. The chairman must confirm the brief."), { labels: ["needs:chairman"] }), []);
  assert.deepEqual(kindsOf(bodyWith("1. ceo approves.", "Waiting-for: unlabelled answer:ceo #3490\n")), []);
  assert.deepEqual(kindsOf(bodyWith("1. Once #4438 merges, go."), { blockedBy: [4438] }), []);
  assert.deepEqual(kindsOf(bodyWith("1. Once #4438 merges, go.", "Waits-on-done-when: 4438.1\n")), []);
  assert.deepEqual(kindsOf(bodyWith("1. Once #4438 merges, go.", "Waiting-for: merged #4438\n")), []);
  assert.deepEqual(kindsOf(bodyWith("1. Once #4438 merges, go."), { blockedBy: [9] }), ["row-outcome"]);
  assert.deepEqual(kindsOf(bodyWith("1. ceo approves.", "Not-before: 2026-10-12\n")), ["seat-act"]);
  assert.deepEqual(kindsOf(bodyWith("1. Read it on day 3.", "Waiting-for: soon\n")), ["future-time"], "an UNREADABLE Waiting-for is not data");
});

test("3. CONTROL: a row, a seat or a date that is only CITED is not refused, and neither is a past or bounding date", () => {
  const CITED = ["1. The refusal names `ceo` as the owner label.", "1. The shape matches #4437 and #4438.", "1. The comment cites ceo's comments 6088554995 and 6088564270.",
    "1. The report is posted to the orchestrator on the row.", "1. The work is done before 2026-10-20.", "1. The count is read by 2026-10-20.", "1. The reading from 2026-10-08 is quoted.",
    "1. The pull request is merged.", "1. Closes #4437 in the body.", "1. Route the finding to ceo and file it ready."];
  for (const line of CITED) assert.deepEqual(kindsOf(bodyWith(line)), [], line);
  assert.deepEqual(kindsOf(bodyWith("1. The reading from 2026-10-09 is quoted.")), [], "today's own date is midnight, already past, not a future time");
});

test("4. the row's OWN Done-when (#4640) passes: its three items name the PR merging, row-file run for real, and an order of `none`", () => {
  const own = "1. The Acceptance passes and the pull request is merged.\n2. Run `row-file` for real on one fixture body per class (three refusals) and on the split version "
    + "(files, filed as `backlog` with `out-of-release` and closed straight after as `not planned`; say so on the pull request). Paste the three refusal texts.\n"
    + "3. Order, as data: none (independent of `a`, `b` and `c`).";
  assert.equal(doneWhenItems(bodyWith(own)).length, 3);
  assert.equal(unsplitDoneWhenRefusal(bodyWith(own), { now: NOW }), null);
});

test("5. the section is read as the section: only under `## Done-when`, outside a fence, a wrapped item is one item, no section is no finding", () => {
  assert.deepEqual(kindsOf(`${HEAD}## What it is\n\nOnce #4438 merges, and ceo approves, on day 3.\n`), [], "prose outside Done-when is not an item");
  assert.deepEqual(kindsOf(bodyWith("```\n1. Once #4438 merges\n```")), [], "a fenced example is not an item");
  assert.deepEqual(kindsOf(bodyWith("1. The reading is posted once\n   #4438 merges and read.")), ["row-outcome"], "a wrapped item is read whole");
  assert.deepEqual(doneWhenItems(bodyWith("1. a\n2. b\n- c")), ["a", "b", "c"]);
  assert.deepEqual(kindsOf(HEAD), [], "no Done-when section is not a finding");
  assert.deepEqual(kindsOf(bodyWith("1. Read it on day 3.\n2. ceo approves.\n3. Once #4438 merges, go.")), ["future-time", "seat-act", "row-outcome"], "every item is judged");
});

function captureStderrInto(written: string[]): RestoreStderr {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

function assertUnsplitRefused(result: RefusedAttempt, creates: number) {
  assert.equal(result.status, 1);
  assert.match(result.said, /READY MEANS FINISHABLE/);
  assert.equal(creates, 0, "nothing was filed");
}

function assertSplitNotRefused(result: AttemptOutput) {
  assert.doesNotMatch(result.said, /READY MEANS FINISHABLE/, "the split version is not refused for it");
}

test("6. WIRED IN: `createIssue` refuses an unsplit body before anything is filed, and does not refuse the same body split", () => {
  const written: string[] = [];
  const restore = captureStderrInto(written);
  let creates = 0;
  const attempt = (doneWhen: string) => {
    written.length = 0;
    const status = createIssueForRow(["--title", "t", "--session=product-manager", "--body", bodyWith(doneWhen)], { spawnGh: () => { creates += 1; return ""; }, run: () => "" });
    return { status, said: written.join("") };
  };
  try {
    assertUnsplitRefused(attempt("1. The pull request is merged.\n2. Once #4438 merges, re-read the count."), creates);
    assertSplitNotRefused(attempt("1. The pull request is merged."));
  } finally {
    restore();
  }
});
