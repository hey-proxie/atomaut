import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { standInStore } from "../failure-alerts/journal-store-fixture.ts";
import { refusingWrite } from "../missing-tickets/refusing-fixture.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BOARD_LINES_2026_10_25 } from "./board-lines-fixture.ts";
import { closeCheck } from "./checks.ts";
import { OVERDUE_MS } from "./dispatch.ts";
import { TOOL_REPOSITORY, toolRelease } from "./due/tool-release-fixture.ts";
import { AFTER_MERGE_CHECKS_HEADING } from "./plan-section/format.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";
import type { CommentSource, Entries, PostedComment, RunLogHolder, WorkStep } from "./sweep.test.types.ts";
import { syncAfterMergeChecks } from "./sweep.ts";


/**
 * A board running from `toolRoot` whose ticket `A11-605` listed one agent check, and whose run log holds merges of the commits `commits` in the tool's repository.
 * @param toolRoot the tool folder the board runs from
 * @param commits the merge commits of the ticket's pull requests
 */
const mergedBoard = (toolRoot: string, commits: readonly string[]) =>
  world([merged("A11-605", ["The next workflow starts."])] as unknown as Entries, { toolRoot, runLog: { "A11-605": commits.map((commit, n) => ({ kind: "merged" as const, url: `https://github.com/${TOOL_REPOSITORY}/pull/${2323 + n}`, commit, at: 1 })) } });

/**
 * A sweep over a temporary state directory, a queue holding `entries`, and a tracker whose comments are recorded (and refused while `refuse` is on); no `comment` at all when `comments` is false. Plan files are named
 * as `PLAN` matches, a pull request's reviews are what `reviews` says, and the clock is what `clock.at` says. A plan is written where the board downloads it.
 * @param entries the entries of the queue
 * @param options the fixture's switches
 * @param options.comments whether the tracker can take comments at all
 * @param options.reviews the review state of each pull request, by its URL
 * @param options.toolRoot the tool folder the board runs from
 * @param options.runLog the run log of the queue
 * @param options.logs the address of the board's log store, when it has one
 */
function world(entries: Entries, { comments = true, reviews = new Map<string, ReviewState>(), toolRoot = "/tool", runLog = {} as NonNullable<Queue["runLog"]>, logs = undefined as string | undefined } = {}) {
  const stateDirectory = temporaryDirectory("after-merge-sweep-");
  const queue = { entries, runLog };
  const posted: PostedComment[] = [];
  const refuse = { on: false };
  const comment = async (key: string, body: string) => {
    if (refuse.on) throw new Error("Linear is down");
    posted.push({ key, body });
  };
  const source: CommentSource = comments ? { comment } : {};
  const codeHost: Pick<CodeHost, "readReviewState"> = { readReviewState: async (url) => reviews.get(url) ?? null };
  const clock = { at: 50_000 };
  const store = { get: () => queue as unknown as Queue, set: (next: Queue) => { Object.assign(queue, next); } };
  const context = { settings: { stateDir: stateDirectory, plan: PLAN, writer: null, ...(logs !== undefined && { monitoring: { logs } }) }, store, source, codeHost, now: () => clock.at, hook: { bin: join(toolRoot, "src", "bin.ts") } } as never;
  const path = afterMergeChecksPath(stateDirectory);
  const plan = (key: string, text: string) => {
    const directory = join(ticketDirectory({ stateDir: stateDirectory } as never, key), "paths");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, `${key}-0001-plan-fit.md`), text);
  };
  return { queue, source, posted, refuse, path, plan, clock, sweep: () => syncAfterMergeChecks(context), checks: () => loadChecks(path).checks };
}

const PLAN = String.raw`-plan-[^/]*\.md$`;

const merged = (key: string, lines: readonly string[]) => ({ ticket: { key, url: `https://linear.app/a11ign/issue/${key}` }, phase: "finished", finishedAt: 1000, afterMerge: lines.map((line) => ({ line, owner: null })) });

/**
 * Close `id` as a person would through the route: on the file, at once.
 * @param path the checks file of the sweep
 * @param id the check's id, such as `A11-238#1`
 * @param result whether the check passed or failed
 */
function closeOnFile(path: string, id: string, result: "passed" | "failed" = "passed") {
  const answer = closeCheck(loadChecks(path), id, { request: { result, evidence: "A11-275 woke on its fleet job", by: "person" }, now: 60_000 });
  assert.ok(answer.ok);
  saveChecks(path, answer.file);
}

test("A11-277: the 33 lines on the board on 2026-10-25 are seeded on the first sweep, each with an owner", async () => {
  const byKey = new Map<string, string[]>();
  for (const [key, line] of BOARD_LINES_2026_10_25) byKey.set(key, [...(byKey.get(key) ?? []), line]);
  const board = world([...byKey].map(([key, lines]) => merged(key, lines)) as unknown as Entries);
  await board.sweep();
  const checks = Object.values(board.checks());
  assert.equal(checks.length, 33);
  assert.deepEqual(checks.filter((check) => check.owner === null).map(({ id }) => id), [], "every line names its owner");
  assert.ok(checks.every((check) => check.state === "open" && check.listedAt === 1000));
  assert.ok(checks.every((check) => check.runner === "agent"), "A11-302: with no plan, each is an agent's, and none is the session's");
});

test("A11-277: a dismissed run keeps its checks", async () => {
  const board = world([merged("A11-245", ["Chairman session: the next run that waits on a fleet job is woken by the board."])] as unknown as Entries);
  await board.sweep();
  board.queue.entries = [];
  await board.sweep();
  assert.deepEqual(Object.keys(board.checks()), ["A11-245#1"], "the run left; its check did not");
  assert.equal(board.checks()["A11-245#1"].state, "open");
});

test("A11-277: a close is posted on its ticket once, and a failed post is tried again at the next sweep", async () => {
  const board = world([merged("A11-245", ["Chairman session: the next run that waits on a fleet job is woken by the board."])] as unknown as Entries);
  await board.sweep();
  assert.deepEqual(board.posted, [], "an open check posts nothing");
  closeOnFile(board.path, "A11-245#1");
  board.refuse.on = true;
  await board.sweep();
  assert.equal(board.checks()["A11-245#1"].posted, undefined, "a refused post is unmarked");
  board.refuse.on = false;
  await board.sweep();
  await board.sweep();
  assert.deepEqual(board.posted, [{
    key: "A11-245",
    body: "After-merge check passed: Chairman session: the next run that waits on a fleet job is woken by the board.\nEvidence: A11-275 woke on its fleet job\nClosed by a person on the ticket board.",
  }], "posted once, on the retry");
  assert.equal(board.checks()["A11-245#1"].posted, true);
});

test("A11-277: a tracker that cannot comment keeps the close on the board, marked not postable, and posts nothing", async () => {
  const board = world([merged("A11-1", ["Chairman session: a check."])] as unknown as Entries, { comments: false });
  await board.sweep();
  closeOnFile(board.path, "A11-1#1", "failed");
  await board.sweep();
  assert.equal(board.checks()["A11-1#1"].posted, false);
  assert.equal(board.checks()["A11-1#1"].state, "failed");
});

test("A11-277: a checks file that cannot be read is left as it is, and the sweep goes on", async () => {
  const board = world([merged("A11-1", ["Chairman session: a check."])] as unknown as Entries);
  await board.sweep();
  writeFileSync(board.path, "{ not json");
  await board.sweep();
  assert.throws(() => loadChecks(board.path), "the file is not written over");
});

test("A11-277: two sweeps at once post each close once", async () => {
  const board = world([merged("A11-238", ["Chairman session: the next stacked step that is approved merges with no person.", "Chairman session: the next approved step merges too."])] as unknown as Entries);
  await board.sweep();
  closeOnFile(board.path, "A11-238#1");
  closeOnFile(board.path, "A11-238#2");
  await Promise.all([board.sweep(), board.sweep()]);
  assert.equal(board.posted.length, 2, "each close is posted once, not once by each sweep");
});

const REVIEW_LINE = "The next pull request numbered 10 or above in lab gets a review.";
const PULL = "https://github.com/a11ign/lab/pull/12";
const reviewPlan = `# Plan\n\n${AFTER_MERGE_CHECKS_HEADING}\n\n- \`${REVIEW_LINE}\`\n  - Runner: board\n  - Observe: review ${PULL}\n  - Evidence: a review on lab #12\n- \`The chairman: the release note is posted.\`\n  - Runner: person\n  - Escalation: outward\n  - Evidence: the post's address\n`;

test("A11-302: a planned line's runner, escalation item, watch and evidence reach its record, and an unplanned line is an agent's", async () => {
  const board = world([merged("A11-260", [REVIEW_LINE, "The chairman: the release note is posted.", "Chairman session: the board shows it."])] as unknown as Entries);
  board.plan("A11-260", reviewPlan);
  await board.sweep();
  const checks = board.checks();
  assert.deepEqual([checks["A11-260#1"].runner, checks["A11-260#1"].observe, checks["A11-260#1"].evidence], ["board", { spec: { kind: "review", url: PULL }, from: 50_000 }, "a review on lab #12"]);
  assert.deepEqual([checks["A11-260#2"].runner, checks["A11-260#2"].escalation, checks["A11-260#2"].evidence], ["person", "outward", "the post's address"]);
  assert.deepEqual([checks["A11-260#3"].runner, checks["A11-260#3"].observe, checks["A11-260#3"].evidence], ["agent", undefined, undefined], "the plan does not name it");
});

test("A11-302: a ticket whose plan cannot be read, or names the session, has its lines seeded as agent checks, and none is held back", async () => {
  const board = world([merged("A11-260", [REVIEW_LINE])] as unknown as Entries);
  board.plan("A11-260", `# Plan\n\n${AFTER_MERGE_CHECKS_HEADING}\n\n- \`${REVIEW_LINE}\`\n  - Runner: nobody\n  - Evidence: x\n`);
  await board.sweep();
  assert.deepEqual([board.checks()["A11-260#1"].state, board.checks()["A11-260#1"].runner], ["open", "agent"]);
  const onSession = world([merged("A11-261", [REVIEW_LINE])] as unknown as Entries);
  onSession.plan("A11-261", `# Plan\n\n${AFTER_MERGE_CHECKS_HEADING}\n\n- \`${REVIEW_LINE}\`\n  - Runner: session\n  - Evidence: x\n`);
  await onSession.sweep();
  assert.deepEqual([onSession.checks()["A11-261#1"].state, onSession.checks()["A11-261#1"].runner], ["open", "agent"], "an old plan that names the session is read as no plan at all");
});

test("A11-277: the board closes a check it observes by itself, with its evidence, and posts the close on the ticket once", async () => {
  const reviews = new Map<string, ReviewState>();
  const board = world([merged("A11-260", [REVIEW_LINE])] as unknown as Entries, { reviews });
  board.plan("A11-260", reviewPlan);
  await board.sweep();
  assert.equal(board.checks()["A11-260#1"].state, "open", "no review yet");
  reviews.set(PULL, { head: "abc", reviews: [{ state: "APPROVED", commit: "abc", at: 1 }] } as unknown as ReviewState);
  await board.sweep();
  await board.sweep();
  const check = board.checks()["A11-260#1"];
  assert.deepEqual([check.state, check.result, check.closedBy], ["passed", `review APPROVED on ${PULL}`, "board"]);
  assert.deepEqual(board.posted, [{ key: "A11-260", body: `After-merge check passed: ${REVIEW_LINE}\nEvidence: review APPROVED on ${PULL}\nClosed by the board on the ticket board.` }]);
});

test("A11-277: a sweep-ticket check records the dependency sweep's filed tickets when it is seeded, and passes on the next one filed", async () => {
  const line = "The next TypeScript major arrives as a ticket.";
  const board = world([merged("A11-255", [line])] as unknown as Entries);
  board.plan("A11-255", `# Plan\n\n${AFTER_MERGE_CHECKS_HEADING}\n\n- \`${line}\`\n  - Runner: board\n  - Observe: sweep-ticket\n  - Evidence: the ticket it files\n`);
  const store = join(board.path, "..", "dependency-tickets.json");
  const state = (tickets: object) => writeFileSync(store, JSON.stringify({ tickets, reruns: {} }));
  state({ "a11ign/atomaut:typescript@6": { state: "filed", ticket: "A11-90", queue: true, queued: true } });
  await board.sweep();
  assert.deepEqual([board.checks()["A11-255#1"].state, board.checks()["A11-255#1"].observe?.filed], ["open", ["a11ign/atomaut:typescript@6"]], "a ticket filed already does not pass it");
  state({ "a11ign/atomaut:typescript@6": { state: "filed", ticket: "A11-90", queue: true, queued: true }, "a11ign/atomaut:typescript@7": { state: "filed", ticket: "A11-301", queue: true, queued: false } });
  await board.sweep();
  assert.deepEqual([board.checks()["A11-255#1"].state, board.checks()["A11-255#1"].result], ["passed", "A11-301 filed by the dependency sweep for a11ign/atomaut:typescript@7"]);
});

test("A11-302: the sweep hands a board check nobody saw pass for 7 days to an agent, keeping what it watched, and sends it to no session", async () => {
  const board = world([] as unknown as Entries);
  const watched = { id: "A11-246#1", key: "A11-246", url: null, line: "The board: the next run that waits on a fleet job is woken.", owner: "The board", runner: "board" as const,
    observe: { spec: { kind: "wake" as const }, from: 1000 }, evidence: "the wake", listedAt: 1000, state: "open" as const };
  saveChecks(board.path, { checks: { [watched.id]: watched } });
  board.clock.at = 1000 + OVERDUE_MS - 1;
  await board.sweep();
  assert.equal(board.checks()["A11-246#1"].runner, "board", "not before 7 days");
  board.clock.at = 1000 + OVERDUE_MS;
  await board.sweep();
  const { runner, observe, handedOff, sentAt, overdueAt } = board.checks()["A11-246#1"];
  assert.deepEqual([runner, observe, handedOff, sentAt, overdueAt], ["agent", watched.observe, "the board watched for wake for 7 days and did not see it", undefined, undefined]);
});

test("A11-302: the sweep passes a windowed board check when its window closes clean and fails it on the first breach, citing the event, and a failure with no ticket writer stays undecided", async () => {
  const window = { spec: { kind: "run-log" as const, event: "finished" as const, match: "lost in a restart", pass: "absent" as const, windowMs: 7 * 24 * 60 * 60_000 }, from: 1000, began: 1000 };
  const watched = () => ({ id: "A11-294#1", key: "A11-294", url: null, line: "No run is lost in a restart for a week.", owner: null, runner: "board" as const, observe: window, evidence: "the run log", listedAt: 1000, state: "open" as const });
  const clean = world([] as unknown as Entries);
  saveChecks(clean.path, { checks: { "A11-294#1": watched() } });
  clean.clock.at = 1000 + 3 * 24 * 60 * 60_000;
  await clean.sweep();
  assert.equal(clean.checks()["A11-294#1"].state, "open", "inside its window");
  clean.clock.at = 1000 + 7 * 24 * 60 * 60_000;
  await clean.sweep();
  assert.deepEqual([clean.checks()["A11-294#1"].state, clean.checks()["A11-294#1"].closedBy], ["passed", "board"]);
  assert.equal(clean.posted.length, 1, "the pass is posted on its ticket");
  const breached = world([{ ticket: { key: "A11-310" }, phase: "running", startedAt: 5 }] as unknown as Entries);
  (breached.queue as RunLogHolder).runLog = { "A11-310": [{ kind: "finished", outcome: "needs-human", reason: "lost in a restart", at: 20_000 }] } as unknown as Queue["runLog"];
  saveChecks(breached.path, { checks: { "A11-294#1": watched() } });
  breached.clock.at = 50_000;
  await breached.sweep();
  const failed = breached.checks()["A11-294#1"];
  assert.deepEqual([failed.state, failed.closedBy, failed.followUp], ["failed", "board", undefined]);
  assert.match(failed.result ?? "", /^A11-310: finished needs-human lost in a restart at 1970-01-01 00:00: /);
  assert.equal(breached.posted.length, 1, "the failure is posted on its ticket");
});

test("A11-277: a Needs-you check seeded from a run that merged weeks ago is shown to the person by the sweep, and is not overdue", async () => {
  const board = world([] as unknown as Entries);
  const held = { id: "A11-233#1", key: "A11-233", url: null, line: "The chairman chooses the licence.", owner: "The chairman", runner: "person" as const, escalation: "legal", evidence: "the licence", listedAt: 0, state: "open" as const };
  saveChecks(board.path, { checks: { [held.id]: held } });
  board.clock.at = 30 * 24 * 60 * 60 * 1000;
  await board.sweep();
  const { sentAt, overdueAt } = board.checks()["A11-233#1"];
  assert.deepEqual([sentAt, overdueAt], [board.clock.at, undefined]);
});

test("HEY-272: a close on a ticket the tracker does not have is tried three times over five sweeps, and then kept on the board as unpostable", async () => {
  const board = world([merged("A11-245", ["Chairman session: the next run that waits on a fleet job is woken by the board."])] as unknown as Entries);
  await board.sweep();
  closeOnFile(board.path, "A11-245#1");
  const gone = refusingWrite();
  board.source.comment = gone.write;
  for (let at = 0; at < 5; at += 1) await board.sweep();
  assert.equal(gone.calls.length, 3);
  assert.equal(board.checks()["A11-245#1"].posted, false);
});

/** What `work` writes to stderr, where the board's log goes, one entry a write. */
async function stderrOf(work: WorkStep): Promise<string[]> {
  const written: string[] = [];
  await captureStderr(written, work);
  return written;
}

/** Runs `work` with what it writes to stderr kept in `written`, and the stream put back after. */
async function captureStderr(written: string[], work: WorkStep): Promise<void> {
  const real = process.stderr.write;
  try {
    process.stderr.write = (chunk: unknown) => {
      written.push(String(chunk));
      return true;
    };
    await work();
  } finally {
    process.stderr.write = real;
  }
}

test("HEY-355: a check whose merge commit the running version holds is queued a verifier run, though no acceptance file names its ticket", async () => {
  const { root, released, git } = toolRelease();
  const board = mergedBoard(root, [released]);
  await answeringPrograms(git, board.sweep);
  const check = board.checks()["A11-605#1"];
  assert.equal(check.waitingFor, undefined);
  assert.equal(typeof check.verifier?.run, "string");
});

test("HEY-355: a ticket with a second merge the running version does not hold still waits for a release", async () => {
  const { root, released, unreleased, git } = toolRelease();
  const board = mergedBoard(root, [released, unreleased]);
  await answeringPrograms(git, board.sweep);
  assert.equal(board.checks()["A11-605#1"].waitingFor, "release");
  assert.equal(board.checks()["A11-605#1"].verifier, undefined);
});

test("HEY-355: a history that cannot be read leaves the check waiting for a release, and the log says why once over two sweeps", async () => {
  const { root, released, git } = toolRelease();
  const unreadable = join(root, "..", "v9.9.9");
  mkdirSync(unreadable);
  writeFileSync(join(unreadable, "package.json"), JSON.stringify({ repository: `https://github.com/${TOOL_REPOSITORY}` }));
  const board = mergedBoard(unreadable, [released]);
  const written = await stderrOf(() => answeringPrograms(git, async () => {
    await board.sweep();
    await board.sweep();
  }));
  const said = written.filter((line) => line.includes("history"));
  assert.equal(board.checks()["A11-605#1"].waitingFor, "release");
  assert.equal(said.length, 1);
  assert.match(said[0], /git cannot read the history of v9\.9\.9/);
});

test("HEY-469: a released wait on a merge into the tool's own repository is due only once the running version holds its commit", async () => {
  const { root, released, unreleased, git } = toolRelease();
  const board = mergedBoard(root, [released, unreleased]);
  await answeringPrograms(git, board.sweep);
  const [open] = Object.values(board.checks());
  const due = 10 * 60 * 60_000;
  const waitingFor = (number: number) => ({ ...open, verifier: undefined, dueAt: due, readAgain: { times: 1, why: "young" }, waitsFor: { pullRequest: `https://github.com/${TOOL_REPOSITORY}/pull/${number}`, until: "released" as const } });
  const elsewhere = "https://github.com/a11ign/screenreader-worker/pull/232";
  board.queue.runLog = { "A11-606": [...board.queue.runLog["A11-605"], { kind: "merged", url: elsewhere, commit: "0".repeat(40), at: 1 }] };
  saveChecks(board.path, { checks: { [open.id]: { ...waitingFor(2323), waitsFor: { pullRequest: elsewhere, until: "released" } } } });
  await answeringPrograms(git, board.sweep);
  assert.equal(board.checks()[open.id].dueAt, due, "no release is known to hold it");
  saveChecks(board.path, { checks: { [open.id]: waitingFor(2324) } });
  await answeringPrograms(git, board.sweep);
  assert.equal(board.checks()[open.id].dueAt, due);
  saveChecks(board.path, { checks: { [open.id]: waitingFor(2323) } });
  await answeringPrograms(git, board.sweep);
  assert.equal(board.checks()[open.id].dueAt, board.clock.at);
});

test("HEY-653: a check parked on agents-doctor with a try left is given to a verifier run once the store holds agents' rows, and no second ticket is filed", async () => {
  const logs = await standInStore([{ at: 40_000, host: "agents", unit: "atomaut-instance.service", text: "ticket:serve: doctor row: node: ok: v24 level=info" }]);
  const board = world([], { logs: logs.url, runLog: { "HEY-595": [{ kind: "merged", url: "https://github.com/a11ign/lab/pull/9", at: 1000 }] } });
  saveChecks(board.path, { checks: { "HEY-595#1": {
    id: "HEY-595#1", key: "HEY-595", url: null, line: "no overlap on both hosts", owner: null, runner: "agent", listedAt: 1000, state: "open", dueAt: 2000,
    verifier: { run: null, tries: 1 }, needs: { capability: "agents-doctor", why: "only this host's doctor is read", request: "f-1" },
  } } });
  await board.sweep();
  logs.close();
  const check = board.checks()["HEY-595#1"];
  assert.deepEqual([check.state, check.needs?.routedTo, check.verifier?.tries, typeof check.verifier?.run], ["open", "this host's verifier run", 2, "string"]);
  assert.deepEqual((board.queue as unknown as Queue).writers?.map(({ mode }) => mode), ["verify"]);
});
