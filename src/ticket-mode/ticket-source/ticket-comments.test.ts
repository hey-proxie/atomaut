import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { TicketComment } from "../../plugins/contracts/tracker-records.types.ts";
import { closeCheck, emptyChecks } from "../after-merge/checks.ts";
import { seedChecks } from "../after-merge/checks/seeding.ts";
import { afterMergeComment } from "../after-merge/list-comment.ts";
import { cycleSentence } from "../board-view/waits/wait-cycles.ts";
import { commentOf } from "../brief-text/closed-work.ts";
import { doneComment } from "../pool-settle/pool-outcome.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { earlyCompletionComment } from "../queue/steps/queue-next-step/early-completion.ts";
import { commentsText, isBoardComment, MAX_COMMENT_CHARS, MAX_COMMENTS, readTicketComments } from "./ticket-comments.ts";
import type { CommentsRead, CommentsReadOptions } from "./ticket-comments.types.ts";

const URL = "https://tracker.example.invalid/ABC-7";
const said = (author: string, createdAt: string, body: string): TicketComment => ({ author, createdAt, body });
const read = (comments: readonly TicketComment[], { complete = true }: CommentsReadOptions = {}): CommentsRead => ({ kind: "read", comments, complete });

test("every comment is given oldest first with its author and date, quoted, and the reader is told a later comment can supersede the description", () => {
  const text = commentsText(read([
    said("Sam Reviewer", "2026-10-20T12:00:00.000Z", "This supersedes the description: the cause is the cache key.\n\nThe fix is one line in `cache.ts`."),
    said("Alex Author", "2026-10-19T09:00:00.000Z", "Could it be the shared database?"),
  ]), { url: URL, audience: "pull request" });
  const first = text.indexOf("**Alex Author, 2026-10-19T09:00:00.000Z:**");
  const second = text.indexOf("**Sam Reviewer, 2026-10-20T12:00:00.000Z:**");
  assert.ok(first > 0 && second > first, "oldest first, whatever order the tracker gave them in");
  assert.ok(text.includes("> This supersedes the description: the cause is the cache key.\n>\n> The fix is one line in `cache.ts`."), "the body is quoted, so its headings cannot read as the brief's");
  assert.match(text, /^\n## The ticket's comments\n/);
  assert.match(text, /A later comment can correct or supersede the description/);
  assert.match(text, /Read every comment before you change anything/);
});

test("the worker is told its pull request body names the comments it acted on, and the planner that its plan does", () => {
  const comments = read([said("Sam Reviewer", "2026-10-20T12:00:00.000Z", "Use the cache key.")]);
  assert.match(commentsText(comments, { url: URL, audience: "pull request" }), /Your pull request body carries a `Comments acted on` section/);
  const plan = commentsText(comments, { url: URL, audience: "plan" });
  assert.match(plan, /Your plan carries a `## Comments acted on` section/);
  assert.match(plan, /Read every comment before you plan/);
});

test("a ticket with no comment a person wrote gets no section", () => {
  assert.equal(commentsText(read([]), { url: URL, audience: "plan" }), "");
  const waitCycle = said("Board", "2026-10-20T12:00:00.000Z", "Wait cycle ABC-1 → ABC-2 → ABC-1: ABC-1 waits on ABC-2.");
  assert.equal(commentsText(read([waitCycle]), { url: URL, audience: "plan" }), "");
});

test("the board's own bookkeeping comments are left out, and a person's comment that only mentions one is kept", () => {
  const text = commentsText(read([
    said("Pat", "2026-10-20T10:00:00.000Z", "After-merge checks for ABC-7, now that acme/web#3 merged:\n- the dashboard loads (ops)"),
    said("Pat", "2026-10-20T11:00:00.000Z", "Note the after-merge checks for ABC-7 are wrong: the dashboard is retired."),
  ]), { url: URL, audience: "pull request" });
  assert.equal(text.includes("the dashboard loads (ops)"), false);
  assert.ok(text.includes("the dashboard is retired"));
});

/** A run of ABC-7 whose pull request acme/web#3 merged, with one After-merge line, for the producers below. */
const merged = {
  ticket: { key: "ABC-7" }, prs: [{ repo: "acme/web", url: "https://github.com/acme/web/pull/3" }], pullStates: { "https://github.com/acme/web/pull/3": "merged" },
  afterMerge: [{ line: "the dashboard loads", owner: "ops" }], steps: [{ step: 1, of: 2, prs: ["https://github.com/acme/web/pull/3"] }],
} as unknown as Entry;

test("every comment the board posts itself reads as bookkeeping, as each producer words it", () => {
  const mergedChecks = seedChecks(emptyChecks(), [merged], { now: 1 });
  const mergedRunComment = present(afterMergeComment(merged, mergedChecks), "the after-merge comment for the merged run");
  const posted = {
    done: doneComment({ reason: "Verified.", evidence: ["ran the check: it passed"] }),
    afterMerge: mergedRunComment,
    closedWork: commentOf({ kind: "none", number: 4, url: "https://github.com/acme/web/pull/4", base: "main", branch: "abc-7", head: "f".repeat(40) }),
    closedUnique: commentOf({ kind: "unique", number: 5, url: "https://github.com/acme/web/pull/5", base: "main", branch: "abc-7", head: "e".repeat(40), commits: [{ sha: "d".repeat(40), subject: "wip" }], files: ["a.ts"], filesComplete: true }),
    putBack: earlyCompletionComment(merged),
    waitCycle: cycleSentence({ id: "c1", keys: ["ABC-1", "ABC-2"], loop: ["ABC-1", "ABC-2", "ABC-1"], edges: [{ from: "ABC-1", to: "ABC-2", kind: "blocked-by" }, { from: "ABC-2", to: "ABC-1", kind: "blocked-by" }] } as never),
  };
  for (const [name, body] of Object.entries(posted)) assert.equal(isBoardComment(body), true, `the board's ${name} comment is bookkeeping: ${body.slice(0, 80)}`);
  for (const body of ["Could it be the shared database?", "Completed? Not yet: the cache key is still wrong.", "Closed pull request #4 was the wrong approach, see below.",
    "Not done yet, though the board's note ends: Completed by the ticket board on the worker's verified outcome.", "The note that the tracker's integration moved the ticket to its completed state is wrong."]) {
    assert.equal(isBoardComment(body), false, `a person's comment is kept: ${body}`);
  }
});

test("a long thread keeps its newest comments, and says how many earlier ones it left out and where to read them", () => {
  const many = Array.from({ length: MAX_COMMENTS + 3 }, (_, i) => said(`Person ${i}`, new Date(Date.UTC(2026, 9, 1, i)).toISOString(), `comment number ${i}`));
  const text = commentsText(read(many), { url: URL, audience: "plan" });
  assert.equal(text.includes("comment number 0\n"), false, "the oldest is left out");
  assert.ok(text.includes(`comment number ${MAX_COMMENTS + 2}`), "the newest is kept");
  assert.equal((text.match(/^\*\*Person \d+, /gm) ?? []).length, MAX_COMMENTS);
  assert.match(text, new RegExp(`3 earlier comments, from 2026-10-01T00:00:00.000Z to 2026-10-01T02:00:00.000Z, are left out of this brief to keep it short: read them at ${URL.replaceAll('.', String.raw`\.`)}`));
});

test("one comment left out is said in the singular", () => {
  const many = Array.from({ length: MAX_COMMENTS + 1 }, (_, i) => said(`Person ${i}`, new Date(Date.UTC(2026, 9, 1, i)).toISOString(), `comment number ${i}`));
  assert.ok(commentsText(read(many), { url: URL, audience: "plan" }).includes(`1 earlier comment, from 2026-10-01T00:00:00.000Z, is left out of this brief to keep it short: read it at ${URL}.`));
});

test("a comment whose time the tracker gave in no readable form sorts first, and the rest stay in order", () => {
  const text = commentsText(read([said("B", "2026-10-02T00:00:00.000Z", "second"), said("X", "yesterday", "undated"), said("A", "2026-10-01T00:00:00.000Z", "first")]), { url: URL, audience: "plan" });
  const order = ["> undated", "> first", "> second"].map((line) => text.indexOf(line));
  assert.deepEqual(order.toSorted((a, b) => a - b), order);
});

test("a comment longer than the cap is cut, and the cut says how much is left and where", () => {
  const longBody = `${"x".repeat(MAX_COMMENT_CHARS)}TAIL`;
  const text = commentsText(read([said("Pat", "2026-10-20T10:00:00.000Z", longBody)]), { url: URL, audience: "plan" });
  assert.equal(text.includes("TAIL"), false);
  assert.ok(text.includes(`(cut: 4 more characters; read the whole comment at ${URL})`));
});

test("a tracker that read only part of the thread, or none of it, is said, never passed over", () => {
  const partialRead = read([said("Pat", "2026-10-20T10:00:00.000Z", "Hi")], { complete: false });
  assert.match(commentsText(partialRead, { url: URL, audience: "plan" }),
    new RegExp(String.raw`The tracker holds more comments than the board read, and the ones it did not read may be the newest: read the rest at ${URL.replaceAll('.', String.raw`\.`)} before you plan\.`));
  const unread = commentsText({ kind: "unread", why: "the tracker answered 503" }, { url: URL, audience: "pull request" });
  assert.match(unread, /^\n## The ticket's comments\n\nThe board could not read this ticket's comments \(the tracker answered 503\)\./);
  assert.match(unread, /read them at https:\/\/tracker\.example\.invalid\/ABC-7 before you change anything/);
  assert.match(unread, /Your pull request body carries a `Comments acted on` section/);
});

test("the read asks the tracker once, and a refusal or a tracker without comments reads as unread with the reason", async () => {
  const asked: string[] = [];
  const source: Pick<TicketSource, "readComments"> = { readComments: async (key) => { asked.push(key); return { comments: [said("Pat", "2026-10-20T10:00:00.000Z", "Hi")], complete: true }; } };
  assert.deepEqual(await readTicketComments(source, "ABC-7"), read([said("Pat", "2026-10-20T10:00:00.000Z", "Hi")]));
  assert.deepEqual(asked, ["ABC-7"]);
  assert.deepEqual(await readTicketComments({ readComments: async () => { throw new Error("Linear answered 503"); } }, "ABC-7"), { kind: "unread", why: "Linear answered 503" });
  assert.deepEqual(await readTicketComments({}, "ABC-7"), { kind: "unread", why: "this tracker does not give the board a ticket's comments" });
});

test("HEY-385: the list of a run with no pull request says so, and reads as bookkeeping", () => {
  const unmerged = { ...merged, prs: [], pullStates: {} } as unknown as Entry;
  const unmergedChecks = seedChecks(emptyChecks(), [unmerged], { now: 1 });
  const comment = present(afterMergeComment(unmerged, unmergedChecks), "the after-merge comment for the unmerged run");
  assert.equal(comment.split("\n", 1)[0], "After-merge checks for ABC-7, which has no pull request:");
  assert.equal(isBoardComment(comment), true);
});

const NO_OWNER = "For a week, no Needs-you card asks the chairman for a check that only a release can do.";

/** A run of A11-275 that finished at 5 with `lines`, none of which the run recorded an owner for. */
const listedRun = (...lines: string[]) => ({ ...merged, ticket: { key: "A11-275" }, finishedAt: 5, afterMerge: lines.map((line) => ({ line, owner: null })) }) as unknown as Entry;

test("HEY-25: a line that names no owner is listed with who runs it, read from its check's record", () => {
  const run = listedRun(NO_OWNER, "A second line.", "A third line.");
  const checks = seedChecks(emptyChecks(), [run], { now: 9, planned: new Map([["A11-275", [
    { line: NO_OWNER, runner: "board" as const, evidence: "x" }, { line: "A third line.", runner: "person" as const, escalation: "legal", evidence: "x" },
  ]]]) });
  const comment = present(afterMergeComment(run, checks), "the after-merge comment of the run");
  assert.deepEqual(comment.split("\n").slice(1), [`- ${NO_OWNER} (run by the board)`, "- A second line. (run by an agent)", "- A third line. (run by the person)"]);
  assert.equal(comment.includes("owner not named"), false);
});

test("HEY-121: a line stored with owner Runner says the recorded runner, whether the run entry or the record holds it", () => {
  const line = "Runner: board. Observe: the /tmp entry count.";
  const run = { ...listedRun(line), afterMerge: [{ line, owner: "Runner" }] } as unknown as Entry;
  const checks = seedChecks(emptyChecks(), [run], { now: 9, planned: new Map([["A11-275", [{ line, runner: "agent" as const, evidence: "x" }]]]) });
  const stored = { checks: { ...checks.checks, "A11-275#1": { ...checks.checks["A11-275#1"], owner: "Runner" } } };
  assert.deepEqual(present(afterMergeComment(run, stored), "the after-merge comment with the stored runner").split("\n").slice(1), [`- ${line} (run by an agent)`]);
});

test("HEY-25: no comment is written while a line has no record of this run's, so no runner is guessed", () => {
  const run = listedRun(NO_OWNER, "A second line.");
  assert.equal(afterMergeComment(run, emptyChecks()), null);
  const seeded = seedChecks(emptyChecks(), [listedRun(NO_OWNER)], { now: 9 });
  assert.equal(afterMergeComment(run, seeded), null, "one of the two is not copied yet");
  const earlier = closeCheck(seedChecks(emptyChecks(), [{ ...run, finishedAt: 1 }], { now: 2 }), "A11-275#1", { request: { result: "passed", evidence: "seen", by: "agent" }, now: 3 });
  assert.ok(earlier.ok);
  assert.equal(afterMergeComment(run, earlier.file), null, "the record closed before this run finished is the earlier run's");
});
