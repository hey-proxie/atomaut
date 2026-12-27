/**
 * #3821: THE GATE READS THE NEWEST COMMENTS OF A CLAIMED ROW, WHATEVER THE ROW'S COMMENT COUNT.
 *
 * `gh issue list --json comments` returns a row's FIRST 100 comments, oldest first, and says nothing about the rest. #3566 had 112: the claim record the gate
 * read was an OLD one, a pull request merged since it read as "merged after the claim", and two live claims were released within two minutes each.
 *
 * THE FAKE IS THE CODE HOST (A11-160, step 9; it was a stub `gh` that answered the by-label connection and the batched GraphQL read). The world holds the claimed rows with their comments; its by-label read cuts a
 * row's comments at the first 100 as a connection that selects `comments(first:100)` does, and its end-of-row read answers the last 100. What the two reads SEND, and how the plugin reads their answers (a refused
 * call, `errors` beside `data`, a row the answer leaves out), are the plugin's: `plugins/github/rows/{board-snapshot-rows,gate-reads}.test.ts`.
 *
 * THE FIXTURE IS THAT SHAPE: an older claim record at the 10th comment, a pull request merged after the 50th and before the 108th, the live claim at the 108th.
 * THE CONTROLS: the same row with 99 comments is HELD before and after the fix (the cap itself), and the same 112 comments with the claim record AT the cap
 * is released by BOTH readings (so "held" is not what a row with a merged pull request always gets).
 *
 * The RED run is the fixture against the page the old `readClaimedRowComments` returned (`oldPage`, the first 100 and nothing else).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { claimRecordComment } from "../../row-claim-program.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { readClaimedRowComments, ISSUE_LIST_COMMENT_CAP } from "../../work-gate/reads.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import type { ClaimedHostOptions } from "./claimed-row-comments.types.ts";

const ROW = 3566;
const SESSION = "worker-3566";
const BRANCH = "agent/the-anchor-3566";
const T0 = Date.parse("2026-10-06T07:00:00Z");
const MINUTE = 60_000;
afterEach(() => forgetActivation());

const at = (n: number) => new Date(T0 + (n - 1) * MINUTE).toISOString();
const record = (n: number) => ({ id: `c${n}`, body: claimRecordComment({ session: SESSION, branch: BRANCH, worktree: "../wt-3566" }), createdAt: at(n), author: { login: "a11ign-ai-workers" } });
const chatter = (n: number) => ({ id: `c${n}`, body: `comment ${n}`, createdAt: at(n), author: { login: "a11ign-ai-leads" } });

/** `total` comments, oldest first, with a claim record at each position named in `claimsAt`. */
const commentsOf = (total: number, claimsAt: number[]) => Array.from({ length: total }, (_, i) => (claimsAt.includes(i + 1) ? record(i + 1) : chatter(i + 1)));

/** What `readClaimedRowComments` is handed in place of `gh`: the fake code host acts on its own state, so a read that reached it would be a read that went around the code host. */
const noGh = (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); };

/**
 * The fake code host holding `rows` as CLAIMED rows (`in-progress`, open), each with the comments given in the page's shape (id, body, createdAt, author{login}); its by-label read answers the FIRST 100
 * comments of a row, oldest first, as a connection that selects `comments(first:100)` does (the cap is the fake's: `withSelectedCommentsPage`), and its end-of-row read answers the LAST 100. `asked(op)`
 * are the requests the code host was given, in order. `end` makes the end-of-row read fail the way GitHub fails it.
 */
function claimedHost(rows: Record<number, object[]>, { end = "answer" }: ClaimedHostOptions = {}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  for (const [number, comments] of Object.entries(rows)) {
    world.rows.set(Number(number), fakeRow(world, Number(number), { labels: [CLAIM_LABEL],
      comments: (comments as ReturnType<typeof chatter>[]).map((c, index) => ({ id: index + 1, body: c.body, createdAt: c.createdAt, author: c.author.login })) }));
  }
  if (end === "throws") world.failures.set("newestCommentsOf", new Error("HTTP 502"));
  const watched = watchedRows(host);
  if (end === "null") watched.host.rows!.newestCommentsOf = () => null;
  else if (end === "carries no row") watched.host.rows!.newestCommentsOf = () => new Map();
  substituteCodeHost(watched.host);
  return { world, asked: (op: string) => watched.calls.filter((call) => call.op === op).map((call) => call.request) };
}

const ROWS_OVER_THE_CAP = { [ROW]: commentsOf(112, [10, 108]) };

test("#3821 a refused list read (#5050: the by-label connection) is still `null`, never `[]` (#1286)", () => {
  const { world } = claimedHost(ROWS_OVER_THE_CAP);
  world.failures.set("readRowsByLabel", new Error("HTTP 403"));
  assert.equal(readClaimedRowComments(noGh), null);
});

test("#3821 two capped rows cost ONE end-of-row read, and it asks for those rows only", () => {
  const { asked } = claimedHost({ ...ROWS_OVER_THE_CAP, 3600: commentsOf(150, [140]), 77: commentsOf(3, [1]) });
  const page = readClaimedRowComments(noGh)!;
  assert.equal(asked("newestCommentsOf").length, 1);
  assert.deepEqual(asked("newestCommentsOf")[0].numbers.toSorted((a: number, b: number) => a - b), [3566, 3600], "the 3-comment row is not asked about");
  assert.equal(asked("newestCommentsOf")[0].last, ISSUE_LIST_COMMENT_CAP, "each row's last 100");
  assert.deepEqual(page.map((r) => r.number).toSorted((a, b) => a - b), [77, 3566, 3600]);
  assert.equal(page.find((r) => r.number === 3600)!.comments.at(-1).body, "comment 150");
});
