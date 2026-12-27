import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TABLE_ROW, boardTruthAudit, postDaysTable } from "../board/board-truth-audit.ts";
import { forgetActivation } from "../plugins/active.ts";
import { DAY, facts, held, requestsOf, row, tracker } from "./board-truth.test.support.ts";

afterEach(() => forgetActivation());

const SCRATCH = mkdtempSync(join(tmpdir(), "board-truth-tick-"));

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/** Any call the tick makes through `gh`, whatever seam makes it, is logged here: the recording `gh` is first on PATH and fails every call. */
const GH_LOG = join(SCRATCH, "gh-calls.log");

writeFileSync(join(SCRATCH, "gh"), `#!/bin/sh\necho "$@" >> "${GH_LOG}"\nexit 1\n`);

chmodSync(join(SCRATCH, "gh"), 0o755);

process.env.PATH = `${SCRATCH}:${process.env.PATH}`;

test("the poster: a table is posted once per edition day -- count first, `0 disagree` stated -- and a second tick, a restart or a second host posts nothing", () => {
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: Number(TABLE_ROW), labels: ["meta"] });
  const record = () => seeded.world.rows.get(Number(TABLE_ROW))!.comments;
  const clear = boardTruthAudit(facts({ openRows: [row(10, ["ready"])] }));
  assert.equal(postDaysTable({ audit: clear, day: DAY, repo: "a/b" }), "posted");
  assert.equal(record().length, 1);
  assert.match(record()[0].body, /^### Board against reality, 2026-10-08\n\n\*\*0 disagree\*\*/);
  assert.deepEqual(requestsOf(seeded, "commentOnIssue").map((request) => [request.repo, request.issue]), [["a/b", TABLE_ROW]], "posted on the record row of the tracker");
  assert.equal(postDaysTable({ audit: clear, day: DAY, repo: "a/b" }), "already-posted");
  assert.equal(record().length, 1, "the second tick of the day posts nothing");
  assert.equal(postDaysTable({ audit: clear, day: "2026-10-09", repo: "a/b" }), "posted");
  assert.equal(record().length, 2, "the twin: the next edition day is a new table");
});

test("the poster asks the record by the day's own heading, and posts nothing it could not decide on", () => {
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: Number(TABLE_ROW), labels: ["meta"] });
  postDaysTable({ audit: boardTruthAudit(facts({})), day: DAY, repo: "a/b" });
  assert.deepEqual(requestsOf(seeded, "headedCommentIdsText").map(({ repo, row: asked, since, heading }) => ({ repo, row: asked, since, heading })),
    [{ repo: "a/b", row: TABLE_ROW, since: "2026-10-07T00:00:00Z", heading: "### Board against reality, 2026-10-08" }], "one page of the record from the day before, by the day's heading");
  const quiet = tracker("a/b");
  assert.equal(postDaysTable({ audit: null, day: DAY, repo: "a/b" }), "no-audit");
  const unreadAudit = boardTruthAudit(facts({ closedRows: null }));
  assert.equal(postDaysTable({ audit: unreadAudit, day: DAY, repo: "a/b" }), "unread", "a table carrying NOT READ would stand for the day");
  assert.deepEqual(quiet.calls, [], "neither asked nor posted");
  const refused = tracker("a/b");
  held({ world: refused.world, number: Number(TABLE_ROW), labels: ["meta"] });
  refused.world.failures.set("headedCommentIdsText", new Error("HTTP 403"));
  assert.throws(() => postDaysTable({ audit: boardTruthAudit(facts({})), day: DAY, repo: "a/b" }), /403/);
  assert.deepEqual(refused.calls.map((c) => c.op), ["headedCommentIdsText"], "a record that could not be asked is not posted to: it might be there already");
  assert.deepEqual(refused.world.rows.get(Number(TABLE_ROW))!.comments, []);
});

test("no test above reached a remote: the recording gh was never called", () => {
  assert.equal(existsSync(GH_LOG) ? readFileSync(GH_LOG, "utf8") : "", "");
  assert.throws(() => execFileSync("sh", ["-c", "gh positive-control"], { stdio: "ignore" }), "resolved through PATH by the shell, so the test spawns no `gh` itself");
  assert.match(readFileSync(GH_LOG, "utf8"), /positive-control/, "the control: a call that IS made is logged, so the empty log above was a reading");
});
