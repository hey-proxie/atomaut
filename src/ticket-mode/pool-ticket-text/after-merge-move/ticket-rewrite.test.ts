import assert from "node:assert/strict";
import { test } from "node:test";

import { afterMergeLines, doneWhenOf } from "../../brief-text/ticket-lines/done-when.ts";
import { decisionsOf } from "../../decisions/ticket-decisions.ts";
import { RELEASE_LINE, TICKET } from "../after-merge-move-fixture.ts";
import { withMoves } from "./ticket-rewrite.ts";

test("A11-275: the rewrite moves the line under After merge with who runs it, and records the move in a Decisions entry of fixed words", () => {
  const rewritten = withMoves(TICKET, [{ line: RELEASE_LINE, reason: "release", who: "Chairman session" }], "2026-10-25");
  const moved = "A real macOS `atomaut update` installing the UI build is quoted. Chairman session, after merge (moved by the planner: it needs a published release).";
  assert.equal(doneWhenOf(rewritten), ["## Done-when", "", "### Before merge", "", "* The tests above pass.", "", "### After merge", "",
    "* For a week, no card asks for it. The chairman, after a week.", `* ${moved}`].join("\n"), "the line leaves Before merge and ends the After-merge part");
  assert.deepEqual(afterMergeLines(rewritten).at(-1), { line: moved, owner: "Chairman session" }, "the After-merge checks list reads who runs it");
  assert.ok(rewritten.endsWith(`## Decisions (the planner, 2026-10-25)\n\n* **${RELEASE_LINE}** is an After-merge check, run by Chairman session: it needs a published release. Reviewers do not block a pull request on it.\n`));
  assert.ok(decisionsOf(rewritten)?.includes("is an After-merge check, run by Chairman session"), "the reviewer's reader finds the entry");
  assert.ok(rewritten.includes("## Notes\n\n- aside"), "the rest of the ticket is kept");
});

test("A11-275: a ticket with no After-merge part gets one after its Before-merge part", () => {
  const ticket = ["## Done-when", "", "### Before merge", "", "- The tests pass.", "- Run it on the chairman's Mac.", "", "## Notes", "", "- aside"].join("\n");
  const rewritten = withMoves(ticket, [{ line: "Run it on the chairman's Mac.", reason: "machine", who: "the person's session" }], "2026-10-25");
  assert.equal(doneWhenOf(rewritten), ["## Done-when", "", "### Before merge", "", "- The tests pass.", "", "### After merge", "",
    "- Run it on the chairman's Mac. the person's session, after merge (moved by the planner: it needs a person's own machine)."].join("\n"));
  assert.match(rewritten, /\n## Notes\n\n- aside\n\n## Decisions \(the planner, 2026-10-25\)\n\n\* \*\*Run it on the chairman's Mac\.\*\* is an After-merge check, run by the person's session: it needs a person's own machine\./);
});

test("A11-275: no move, or a ticket with no Before-merge part, leaves the description as it is", () => {
  assert.equal(withMoves(TICKET, [], "2026-10-25"), TICKET);
  const afterOnly = "## Done-when\n\n### After merge\n\n- a line\n";
  assert.equal(withMoves(afterOnly, [{ line: "a line", reason: "unreachable", who: "x" }], "2026-10-25"), afterOnly);
});

test("A11-275: the same line twice under Before merge moves both, and the Decisions entry records it once", () => {
  const ticket = ["## Done-when", "", "### Before merge", "", "- Run it on the Mac.", "- Run it on the Mac.", ""].join("\n");
  const rewritten = withMoves(ticket, [{ line: "Run it on the Mac.", reason: "machine", who: "x" }], "2026-10-25");
  assert.equal(rewritten.match(/\*\*Run it on the Mac\.\*\* is an After-merge check/g)?.length, 1);
});
