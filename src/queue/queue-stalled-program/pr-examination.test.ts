/** `examinePr`: one open pull request asked all three questions. */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";

import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { PR_1617_GATES, UNORDERED_PAIRS } from "./gate-runs.test.support.ts";
import { examinePr } from "./pr-examination.ts";

/** A head no clone holds: by the program (`file`) and its arguments (`args`), what the real `git log` says of these invented shas. */
const HEAD_NOT_FETCHED: StandIn = ({ file, args }) => (file === "git" && args[0] === "log" ? { status: 128, stderr: "fatal: bad object" } : undefined);
after(standInForFile(HEAD_NOT_FETCHED));

afterEach(() => forgetActivation());

const OLD_HEAD = "a".repeat(40);

const FRESH_HEAD = "b".repeat(40);

const FORCE_PUSHED_HEAD = "c".repeat(40);

/**
 * The shas are fake and the committer dates are injected, never read from real commit objects: the acceptance job's `fetch-depth: 1` checkout holds one commit, so a real historical sha is unreachable there.
 * An unreachable head reads as age zero, so the date is injected rather than fetched.
 */
const HEAD_COMMITTED_AT = {
  [OLD_HEAD]: "2026-09-20T19:01:50Z",
  [FRESH_HEAD]: "2026-09-20T19:31:00Z",
  [FORCE_PUSHED_HEAD]: "2026-09-20T20:05:57Z",
};

const fakeHeadGit = (commandArguments: string[]) => {
  const sha = commandArguments.at(-1);
  const date = sha === undefined ? undefined : HEAD_COMMITTED_AT[sha as keyof typeof HEAD_COMMITTED_AT];
  return date === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: `${date}\n` };
};

test("examinePr: #1810's own shape -- open, not armed, not draft, old head, zero check runs -- named by "
  + "number, independent of the armed/green precondition every other check in this file requires", () => {
  const now = Date.parse("2026-09-20T19:10:00Z");
  const result = examinePr({
    number: 1810, headRefOid: OLD_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.examined, false, "never armed/green -- the other checks correctly skip it");
  assert.equal(result.neverScheduled?.number, 1810);
  assert.match(result.neverScheduled?.reason ?? "", /GitHub did not schedule anything for this commit/);
});

test("examinePr: a fresh head (seconds old, no runs yet) is not flagged by the never-scheduled check", () => {
  const now = Date.parse("2026-09-20T19:31:05Z");
  const result = examinePr({
    number: 1900, headRefOid: FRESH_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("#1814 REGRESSION: an old pull request whose head was just force-pushed -- a brand-new headRefOid, "
  + "zero check runs, and the head itself only seconds old -- must NOT be flagged, even though the pull "
  + "request as a whole may have been open for a long time. `examinePr` no longer reads `pr.createdAt` at "
  + "all -- there is no such field on `QueuedPr` any more -- specifically because GitHub zeroes "
  + "`statusCheckRollup` on a force-push/synchronize while `createdAt` never moves, so the old code's "
  + "`prAgeMs` (from `createdAt`) could already be past the 5-minute floor before GitHub had scheduled "
  + "anything for the fresh head. Only the head commit's own committer date may drive this verdict.", () => {
  const now = Date.parse("2026-09-20T20:06:05Z");
  const result = examinePr({
    number: 1814, headRefOid: FORCE_PUSHED_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("examinePr: an old head with at least one check run, whatever its conclusion, is not flagged", () => {
  const now = Date.parse("2026-09-20T19:10:00Z");
  const result = examinePr({
    number: 1901, headRefOid: OLD_HEAD, autoMergeRequest: null,
    statusCheckRollup: [{ name: "gate", conclusion: "FAILURE" }], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("examinePr: an old, empty-rollup draft is never flagged", () => {
  const now = Date.parse("2026-09-20T19:10:00Z");
  const result = examinePr({
    number: 1902, headRefOid: OLD_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: true,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("#1623 WIRING: the report's per-PR examination names #1617 by number and never examines it as green", () => {
  const result = examinePr({ number: 1617, headRefOid: "84f684dd57b246aab509855b309a7f3ddad9a97c",
    autoMergeRequest: { enabledAt: "2026-09-14T14:49:11Z" }, statusCheckRollup: PR_1617_GATES },
  Date.parse("2026-09-14T14:56:31Z"));
  assert.equal(result.examined, false);
  assert.equal(result.superseded?.number, 1617);
  assert.match(result.superseded?.reason ?? "", /^blocked by a superseding cancelled gate/);
});

test("#1623, #1631's review: the report's per-PR examination does not name an unordered pair", () => {
  for (const [label, runs] of Object.entries(UNORDERED_PAIRS)) {
    assertUnorderedNotExamined(label, runs);
  }
});

function assertUnorderedNotExamined(label: string, runs: object[]) {
  const result = examinePr({ number: 1631, headRefOid: "43cf24ed238afc244b0def8cba0af0464a354da6",
    autoMergeRequest: { enabledAt: "2026-09-14T15:00:00Z" }, statusCheckRollup: runs }, Date.parse("2026-09-14T15:30:00Z"));
  assert.equal(result.superseded, undefined, label);
  assert.equal(result.examined, false, label);
}
