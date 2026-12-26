// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected; the board's two session routes are called over the pool's own queue and state directory
import { test } from "node:test";
import { utimesSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { workingNote } from "../../board-view/pull-status-and-notes.ts";
import { clockOf } from "../../board-view/update-banner.ts";
import { deadlineOf } from "../../board-view/wait-deadline.ts";
import { sessionAnswerRoute, loadAnswers, sessionAnswersPath } from "../../session-asks/session-answers.ts";
import type { AnswerReply } from "../../session-asks/session-answers.types.ts";
import { sessionAsksRoute } from "../../session-asks/session-asks.ts";
import type { SessionAsksView } from "../../session-asks/session-asks.types.ts";
import { withAsks } from "../../merge-holds/ask.ts";
import type { Holds } from "../../merge-holds/decide.types.ts";
import assert from "node:assert/strict";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 9, 25, 10, 0, 0);
const ASK = "run `atomaut update` on the Mac; a pass reads installed 0.312.0";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A run whose worker is at work again when the session answers its ask, so the board has read nothing of it. */
async function answeredAtWork() {
  const run = await askingRun();
  run.status.set(NAME, "working");
  await run.pass();
  assert.equal((run.answer("installed 0.312.0")[1] as AnswerReply).run, "at-work");
  return run;
}

/**
 * NBF-1 wrote `working` declaring a `session` wait and went idle: the pool, its fakes, the clock a test moves, and the two session routes over the pool's own queue.
 * @param until the deadline the worker's declared wait ends at, as ISO text
 */
async function askingRun(until = "2026-10-25T14:00:00Z") {
  let clock = T0;
  const made = poolFixture({ now: () => clock });
  const pool = made.restart({});
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  const write = async (outcome: Record<string, unknown>, on = pool) => {
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock), new Date(clock));
    made.status.set(NAME, "idle");
    await on.tick();
    await flush();
  };
  await write({ kind: "working", reason: "needs the Mac", waitingOn: [{ session: ASK }], until });
  const board = { stateDir: made.settings.stateDir, now: () => clock, queue: made.store.get };
  const asks = () => (sessionAsksRoute(board, { method: "GET", path: "/api/session-asks", query: new URLSearchParams() })![1] as SessionAsksView).asks;
  const answer = (result: string, ask = ASK) => sessionAnswerRoute(board, { method: "POST", path: "/api/session-asks/NBF-1/answer", body: { ask, result } })!;
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE)).map((arguments_) => String(arguments_.at(-1)));
  const pass = async (ms = MIN, on = pool) => { clock += ms; await on.tick(); await flush(); };
  const passes = async (count: number, ms = MIN, on = pool) => { for (let i = 0; i < count; i += 1) await pass(ms, on); };
  return { ...made, write, asks, answer, prompts, pass, passes, working: () => made.entry("NBF-1").working, note: () => workingNote(made.entry("NBF-1")) };
}

test("A11-275: a worker that declares an ask for the person's session is waiting, not Needs you, and the ask is in the session's queue", async () => {
  const run = await askingRun();
  await run.passes(3);
  assert.equal(run.working()?.waiting, true);
  assert.equal(run.working()?.stalled, undefined);
  const until = clockOf(deadlineOf(run.working()!));
  assert.equal(run.note()?.text, `Waiting on the person's session: ${ASK} (asked, no answer yet), until ${until}`);
  assert.equal(run.note()?.waiting, true);
  assert.equal(run.entry("NBF-1").outcome, undefined, "the run has no outcome: it is not finished, so it cannot be Needs you");
  assert.deepEqual(run.asks(), [{ kind: "waiting-run", key: "NBF-1", url: "https://linear.app/x/NBF-1", pullRequests: [], ask: ASK, sentAt: T0, answer: "/api/session-asks/NBF-1/answer" }]);
  assert.deepEqual(run.prompts(), [], "nobody is prompted while the ask is open");
});

test("HEY-404: the session's queue names the pull request a first run opened", async () => {
  const run = await askingRun();
  const url = "https://github.com/x/nbl-ui-netbox/pull/1";
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, opened: [{ repo: "nbl-ui-netbox", url }] })) });
  assert.deepEqual(run.asks().map((ask) => "pullRequests" in ask && ask.pullRequests), [[url]]);
});

test("A11-275: the session's answer finishes the wait and the worker is prompted once, with the result in the prompt", async () => {
  const run = await askingRun();
  await run.passes(2);
  assert.deepEqual(run.answer("installed 0.312.0"), [200, { key: "NBF-1", ask: ASK, result: "installed 0.312.0", run: "waiting" }]);
  assert.deepEqual(run.asks(), [], "an answered ask leaves the queue");
  await run.passes(6);
  assert.equal(run.prompts().length, 1, "exactly one prompt");
  assert.ok(run.prompts()[0].startsWith(`What you waited on has finished: the person's session answered "${ASK}": installed 0.312.0. Act on it`), run.prompts()[0]);
  assert.equal(run.working()?.woke?.why, "finished");
  assert.equal(run.working()?.stalled, undefined);
});

test("A11-275: an ask nobody answers wakes the worker once at its deadline to declare it again, and is not Needs you", async () => {
  const run = await askingRun("2026-10-25T10:30:00Z");
  await run.passes(40);
  assert.equal(run.prompts().length, 1);
  assert.ok(run.prompts()[0].startsWith(`Your wait passed its deadline (2026-10-25T10:30:00.000Z) with these still pending: the person's session: ${ASK}`), run.prompts()[0]);
  assert.equal(run.working()?.woke?.why, "late");
  assert.deepEqual(run.answer("too late")[0], 409, "the session is told the wait has ended");
});

test("A11-275: an answer given for an earlier declaration of the same words does not finish a later one", async () => {
  const run = await askingRun();
  await run.passes(2);
  run.answer("first answer");
  await run.passes(6);
  assert.equal(run.working()?.woke?.why, "finished");
  await run.pass();
  await run.write({ kind: "working", reason: "needs the Mac again", waitingOn: [{ session: ASK }], until: "2026-10-25T14:00:00Z" });
  await run.passes(6);
  assert.equal(run.working()?.woke, undefined, "the earlier answer does not wake the new declaration");
  assert.equal(run.asks().length, 1, "and the ask is in the queue again, with the new time");
  assert.equal(run.prompts().length, 1, "only the first wake was sent");
});

const UNTIL = "2026-10-25T14:00:00Z";
const declaring = (ask: string, until = UNTIL) => ({ kind: "working", reason: "needs the Mac", waitingOn: [{ session: ask }], until });
const OTHER = "read the version the Mac prints; a pass reads 0.313.0";

test("HEY-405: an answer the worker was not told answers the same ask declared again, and the wake carries it", async () => {
  const run = await answeredAtWork();
  await run.write(declaring(ASK));
  await run.passes(6);
  assert.equal(run.prompts().length, 1, "exactly one prompt");
  assert.ok(run.prompts()[0].startsWith(`What you waited on has finished: the person's session answered "${ASK}": installed 0.312.0. Act on it`), run.prompts()[0]);
  assert.deepEqual(run.asks(), [], "nothing is left for the session");
  assert.equal(run.entry("NBF-1").outcome, undefined);
});

test("HEY-405: a restart of the board between the answer and the wake loses nothing, and no later board sends it again", async () => {
  const run = await answeredAtWork();
  const restarted = run.restart({});
  run.status.set(NAME, "idle");
  await run.write(declaring(ASK), restarted);
  await run.passes(6, MIN, restarted);
  assert.equal(run.prompts().length, 1);
  assert.match(run.prompts()[0], /answered ".*": installed 0\.312\.0/);
  await run.passes(6, MIN, run.restart({}));
  assert.equal(run.prompts().length, 1, "the answer was handed over once");
});

test("HEY-405: an answer to an ask since reworded goes with the next wake, with its ask in full, and does not wake the run early", async () => {
  const run = await answeredAtWork();
  await run.write(declaring(OTHER));
  await run.passes(6);
  assert.deepEqual(run.prompts(), [], "the new ask is not answered");
  assert.equal(run.asks().length, 1);
  run.answer("0.313.0", OTHER);
  await run.passes(6);
  assert.equal(run.prompts().length, 1);
  assert.ok(run.prompts()[0].startsWith(`What you waited on has finished: the person's session answered "${OTHER}": 0.313.0. The person's session also answered "${ASK}": installed 0.312.0. Act on it`), run.prompts()[0]);
});

test("HEY-405: an answer the worker was not told goes with a late wake too", async () => {
  const run = await answeredAtWork();
  await run.write(declaring(OTHER, "2026-10-25T10:30:00Z"));
  await run.passes(40);
  assert.equal(run.prompts().length, 1);
  assert.ok(run.prompts()[0].includes(`${OTHER} has not answered yet. The person's session also answered "${ASK}": installed 0.312.0. Check them`), run.prompts()[0]);
});

test("HEY-405: the prompt herdr refuses leaves the answer untold, so the retry carries it", async () => {
  const run = await answeredAtWork();
  let refusals = 1;
  const flaky = run.restart({ herdr: (arguments_) => {
    const out = run.herdr.run(arguments_);
    if (arguments_.includes("prompt") && refusals-- > 0) throw new Error("herdr exited 1");
    return out;
  } });
  run.status.set(NAME, "idle");
  await run.write(declaring(OTHER, "2026-10-25T10:10:00Z"), flaky);
  await run.passes(12, MIN, flaky);
  assert.equal(run.prompts().length, 2, "refused once, then sent");
  assert.ok(run.prompts()[1].includes(`also answered "${ASK}": installed 0.312.0`), run.prompts()[1]);
});

test("HEY-405: the answer is marked told on disk when the prompt is sent", async () => {
  const run = await answeredAtWork();
  const toldAt: unknown[] = [];
  const watched = run.restart({ herdr: (arguments_) => {
    if (arguments_.includes("prompt")) toldAt.push(loadAnswers(sessionAnswersPath(run.settings.stateDir)).answers[0].toldAt);
    return run.herdr.run(arguments_);
  } });
  run.status.set(NAME, "idle");
  await run.write(declaring(ASK), watched);
  await run.passes(3, MIN, watched);
  assert.deepEqual(toldAt.map((at) => typeof at), ["number"]);
});

test("HEY-405: a wake that carries an answer is not sent when the record cannot be written", async () => {
  const run = await answeredAtWork();
  mkdirSync(`${sessionAnswersPath(run.settings.stateDir)}.next`);
  await run.write(declaring(ASK));
  await run.passes(8);
  assert.deepEqual(run.prompts(), []);
  assert.match(run.working()?.stallReason ?? "", /could not be recorded as told/);
});

/** What the merge queue's hold makes of the pull request of `run`, given the answers on disk and the hold it had (`held`). */
function holdOf(run: Awaited<ReturnType<typeof askingRun>>, held: Holds = {}) {
  const url = "https://github.com/x/nbl-ui-netbox/pull/1";
  const queue = run.store.get();
  const opened = { ...queue, entries: queue.entries.map((entry) => ({ ...entry, opened: [{ repo: "nbl-ui-netbox", url }] })) };
  const holds = withAsks(held, opened, loadAnswers(sessionAnswersPath(run.settings.stateDir)));
  return { holds, ask: holds[url]?.ask };
}

test("HEY-405: an answer handed over still answers the declaration it was handed to", async () => {
  const run = await answeredAtWork();
  await run.write(declaring(ASK));
  await run.passes(6);
  assert.equal(run.prompts().length, 1);
  assert.equal(holdOf(run).ask, undefined, "no hold is placed for an ask the worker has the answer to");
  assert.deepEqual(run.answer("installed 0.312.0")[0], 200, "the same answer again is not refused");
  assert.equal((run.answer("installed 0.312.0")[1] as AnswerReply).run, "told");
});

test("HEY-405: the merge queue holds the pull request until the worker has been told, then counts the ask answered", async () => {
  const run = await answeredAtWork();
  await run.write(declaring(ASK));
  const before = holdOf(run);
  assert.equal(before.ask?.answered, undefined, "held: the worker has not heard the result");
  await run.passes(1);
  await run.passes(6);
  assert.equal(run.prompts().length, 1);
  assert.equal(holdOf(run, before.holds).ask?.answered, true);
});
