// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every code host here is a fake injected through the pool context; no case asks which GitHub account the host declares
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { boardSignalsPath, loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { syncBoardSignals } from "../board-signals/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { syncTicketlessPulls } from "./sweep.ts";
import { cancelledRerunWords } from "../board-view/cancelled-rerun-words.ts";
import { MAX_CANCELLED_RERUNS, MAX_REFUSALS } from "../pr-state-machine/pr-state-machine.ts";
import { declaredIdentities, reviewTrustOf } from "../../review/review-trust.ts";
import { loadRerunTries, rerunTriesPath, saveRerunTries } from "./rerun-tries.ts";
import type { World, TestBoard, AsyncRun, LineTake, RerunRunsStub, OpenPullUrlsStub, Restore, BlockedOptions } from "./sweep.types.ts";
import assert from "node:assert/strict";

const MIN = 60_000;
const NOW = 1_764_950_000_000;
const REPOSITORY = "a11ign/a11ign";
const SWEEP = "https://github.com/a11ign/a11ign/pull/5755";
const HELD = "https://github.com/a11ign/a11ign/pull/5760";
const OUTSIDER = "https://github.com/a11ign/a11ign/pull/5761";
const DRAFT = "https://github.com/a11ign/a11ign/pull/5762";
const HEAD = "abcdef1234567890";

/** A pull request at {@link HEAD} with changes requested by the reviewer 21 minutes before {@link NOW}, by an author `trust` says is or is not the org's own; `view` is what GitHub says of it besides. */
const blocked = ({ trust = "inside", view = {} }: BlockedOptions = {}): ReviewState => ({
  head: HEAD, trust, settled: true, view: { reviews: [], ...view },
  reviews: [{ author: "a11ign-reviewer[bot]", state: "CHANGES_REQUESTED", commit: HEAD, at: NOW - 21 * MIN }],
});

const GREEN = { head: HEAD, failing: [], failedAt: null } as unknown as PullFeedback;

/** The finished run of `A11-9` that holds the pull request at `url`. */
const holding = (url: string): Entry => ({ ticket: { key: "A11-9" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url }] } }) as unknown as Entry;
/** A board over `world`, with a state directory of its own. */
function boardOf(world: World): TestBoard {
  const stateDirectory = temporaryDirectory("ticketless-pulls-");
  const codeHost = {
    readOwnLogin: async () => "a11ign-worker[bot]",
    openPullUrlsOf: async (repository: string) => (repository === REPOSITORY ? world.urls : []),
    readReviewState: async (url: string) => world.states[url] ?? null,
    readPullFeedback: async (url: string) => world.feedback[url] ?? null,
    ...(world.rerunnable ? {
      rerunRuns: async (runs: readonly string[]) => { world.reruns.push([...runs]); return world.refusal; },
      runsInProgress: async () => world.busy,
    } : {}),
  };
  const context = { settings: { stateDir: stateDirectory, filing: { dailyCap: 10 } }, source: {}, deps: {}, get reviewer() { return world.reviewerOn ? {} : undefined; }, codeHost, store: { get: () => ({ entries: world.entries }) }, now: () => world.now } as unknown as PoolContext;
  return { context, stateDir: stateDirectory };
}

const sync = (context: PoolContext): Promise<void> => syncTicketlessPulls(context, async () => [REPOSITORY]);

const world = (over: Partial<World> = {}): World => ({ urls: [SWEEP], states: { [SWEEP]: blocked() }, feedback: { [SWEEP]: GREEN }, entries: [], reviewerOn: true, reruns: [], busy: false, refusal: null, rerunnable: true, now: NOW, ...over });

test("A11-542: a ticketless pull request at changes requested for 21 minutes is one ticketless-pull signal, and needs_attention lists it", async () => {
  const { context, stateDir: stateDirectory } = boardOf(world());
  await sync(context);
  const signals = loadSignals(stateDirectory);
  assert.deepEqual(signals.map(({ kind, key, since }) => [kind, key, since]), [["ticketless-pull", null, NOW - 21 * MIN]]);
  const items = attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals }, NOW);
  assert.deepEqual(items.map(({ kind, reason }) => [kind, reason]), [["ticketless-pull", "a11ign/a11ign #5755 (no ticket holds it): changes requested by a11ign-reviewer[bot] at abcdef1"]]);
});

test("A11-542: one a ticket's run holds, one by an author outside the org and a draft are not written", async () => {
  const states = { [SWEEP]: blocked(), [HELD]: blocked(), [OUTSIDER]: blocked({ trust: "outside" }), [DRAFT]: blocked({ view: { isDraft: true } }) };
  const feedback = { [SWEEP]: GREEN, [HELD]: GREEN, [OUTSIDER]: GREEN, [DRAFT]: GREEN };
  const { context, stateDir: stateDirectory } = boardOf(world({ urls: [SWEEP, HELD, OUTSIDER, DRAFT], states, feedback, entries: [holding(HELD)] }));
  await sync(context);
  assert.deepEqual(loadSignals(stateDirectory).map(({ reason }) => reason.split(" (", 1)[0]), ["a11ign/a11ign #5755"]);
});

/** HEY-108: the repository was transferred (a11ign/a11ign is hey-proxie/atomaut now): GitHub lists the pull request under its new name, and a run may have recorded it under either. */
const MOVED = "https://github.com/hey-proxie/atomaut/pull/2311";
const OLD_NAME = "https://github.com/a11ign/a11ign/pull/2311";

for (const [what, recorded] of [["under its new name", MOVED], ["under its new name, spelled in another case with a trailing slash", "https://github.com/Hey-Proxie/atomaut/pull/2311/"], ["under the name it had before the transfer", OLD_NAME]] as const) {
  test(`HEY-108: a pull request of a transferred repository that a ticket's run recorded ${what} is held, so it is no ticketless-pull`, async () => {
    const { context, stateDir: stateDirectory } = boardOf(world({ urls: [MOVED], states: { [MOVED]: blocked() }, feedback: { [MOVED]: GREEN }, entries: [holding(recorded)] }));
    await sync(context);
    assert.deepEqual(loadSignals(stateDirectory), []);
  });
}

test("HEY-108: a transferred repository's pull request that no run holds under either name is still one ticketless-pull signal", async () => {
  const { context, stateDir: stateDirectory } = boardOf(world({ urls: [MOVED], states: { [MOVED]: blocked() }, feedback: { [MOVED]: GREEN }, entries: [holding(SWEEP)] }));
  await sync(context);
  assert.deepEqual(loadSignals(stateDirectory).map(({ reason }) => reason.split(" (", 1)[0]), ["hey-proxie/atomaut #2311"]);
});

/** The reads that answer "could not ask", each what a world whose first sweep wrote the signal reads next. */
const UNKNOWN_READS: readonly (readonly [string, Partial<World>])[] = [
  ["an unread review state", { states: { [SWEEP]: null } }],
  ["unread feedback", { feedback: { [SWEEP]: null } }],
  ["a repository that could not be listed", { urls: null }],
];

for (const [what, unread] of UNKNOWN_READS) {
  test(`A11-542: ${what} keeps the last signal rather than clearing it`, async () => {
    const github = world();
    const { context, stateDir: stateDirectory } = boardOf(github);
    await sync(context);
    const written = loadSignals(stateDirectory);
    Object.assign(github, unread);
    await sync(context);
    assert.deepEqual(loadSignals(stateDirectory), written);
  });
}

test("A11-542: a push clears the signal: the review is no longer at the head", async () => {
  const github = world();
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  github.states = { [SWEEP]: { ...blocked(), head: "0123456fedcba987" } };
  await sync(context);
  assert.deepEqual(loadSignals(stateDirectory), []);
});

test("A11-542: the source writes only its own list, and a board with no reviewer clears it", async () => {
  const github = world();
  const { context, stateDir: stateDirectory } = boardOf(github);
  const other: BoardSignal = { kind: "tracker-full", key: null, reason: "the tracker holds 248 of its 250 issues", since: 1, act: "archive closed issues" };
  setSignals(stateDirectory, "tracker-upkeep", [other]);
  await sync(context);
  assert.deepEqual(loadSignals(stateDirectory).map(({ kind }) => kind), ["tracker-full", "ticketless-pull"]);
  github.reviewerOn = false;
  await sync(context);
  assert.deepEqual(loadSignals(stateDirectory), [other]);
});

test("A11-542: the board's signals sweep runs this source on every refresh", async () => {
  const { context, stateDir: stateDirectory } = boardOf(world({ reviewerOn: false }));
  setSignals(stateDirectory, "ticketless-pulls", [{ kind: "ticketless-pull", key: null, reason: "a11ign/a11ign #5755 (no ticket holds it): is red at abcdef1: suite", since: 1, act: "a person" }]);
  await syncBoardSignals({ ...context, source: {} } as PoolContext);
  const written = readFileSync(boardSignalsPath(stateDirectory), "utf8");
  assert.deepEqual(JSON.parse(written), { "ticketless-pulls": [] });
});

test("A11-542: a board with no reviewer and no signal of this source writes nothing, so a host that never had a reviewer never gains the source's key", async () => {
  const { context, stateDir: stateDirectory } = boardOf(world({ reviewerOn: false }));
  await sync(context);
  assert.equal(existsSync(boardSignalsPath(stateDirectory)), false);
});

/** Dependabot's pull request #5771 of a11ign/a11ign, at its head `7a671e0f`, where it stuck. */
const DEPENDABOT = "https://github.com/a11ign/a11ign/pull/5771";
const DEPENDABOT_HEAD = "7a671e0f00775dd1dcb9862f577c387de16f7ef5";
/** The three cancelled runs of `gate` at that head, as the check's job pages name them. */
const FIRST_CANCELLED = "https://github.com/a11ign/a11ign/actions/runs/49223292515/job/151429661783";
const SECOND_CANCELLED = "https://github.com/a11ign/a11ign/actions/runs/49223293261/job/151429670306";
const THIRD_CANCELLED = "https://github.com/a11ign/a11ign/actions/runs/49223294638/job/151429766610";

/** The review state of #5771 at `head`: approved there by the reviewer. */
const approvedDependabot = (head = DEPENDABOT_HEAD): ReviewState => ({
  head, trust: "inside", settled: true, view: { reviews: [] },
  reviews: [{ author: "a11ign-reviewer[bot]", state: "APPROVED", commit: head, at: NOW - 60 * MIN }],
});

/** What the host reads of #5771: approved at its head, armed, BLOCKED, with `runs` its cancelled runs of `gate`. `over` changes it. */
const stuck = (runs: readonly string[], over: Partial<PullFeedback> = {}): PullFeedback => ({
  state: "open", head: DEPENDABOT_HEAD, failing: [], failedAt: null, verdictAtHead: "approved", reviewDecision: "approved", armed: true, blocked: true,
  cancelledRequired: runs.map((detailsUrl) => ({ name: "gate", detailsUrl })), ...over,
}) as unknown as PullFeedback;

const dependabotWorld = (over: Partial<World> = {}): World => world({ urls: [DEPENDABOT], states: { [DEPENDABOT]: approvedDependabot() }, feedback: { [DEPENDABOT]: stuck([FIRST_CANCELLED, SECOND_CANCELLED, THIRD_CANCELLED]) }, ...over });

/** What the board said to its own log while `run` ran. */
async function logged(run: AsyncRun): Promise<string> {
  const said: string[] = [];
  await runCapturingStderr(run, (line) => { said.push(line); });
  return said.join("");
}

/** Runs `run` with each stderr write given to `take` instead of written, and stderr restored whatever way `run` ends. */
async function runCapturingStderr(run: AsyncRun, take: LineTake): Promise<void> {
  const restore = redirectStderr(take);
  try {
    await run();
  } finally {
    restore();
  }
}

/** Sends each stderr write to `take` instead of writing it; answers the function that puts stderr back. */
function redirectStderr(take: LineTake): Restore {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => { take(line); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}test("A11-618: a Dependabot pull request of a11ign reads as inside, so the sweep reads it: #5771's own fields", () => {
  const read = { isCrossRepository: false, author: { login: "app/dependabot" } };
  assert.equal(reviewTrustOf(read, declaredIdentities({ host: null })), "inside");
});

test("A11-618: #5771's shape: the first sweep reruns the first cancelled run only, a busy head is left alone, and the next quiet sweep reruns the second", async () => {
  const github = dependabotWorld();
  const { context } = boardOf(github);
  const said = await logged(() => sync(context));
  assert.deepEqual(github.reruns, [[FIRST_CANCELLED]]);
  assert.ok(said.includes(cancelledRerunWords({ url: DEPENDABOT, head: DEPENDABOT_HEAD, checks: ["gate"] })), "the board's log says it reran it");
  github.feedback = { [DEPENDABOT]: stuck([FIRST_CANCELLED, SECOND_CANCELLED, THIRD_CANCELLED]) };
  github.busy = true;
  await sync(context);
  assert.equal(github.reruns.length, 1, "a run in progress at the head: no rerun");
  github.busy = null;
  await sync(context);
  assert.equal(github.reruns.length, 1, "a read of whether a run is in progress that failed is not a quiet head");
  github.busy = false;
  github.feedback = { [DEPENDABOT]: stuck([SECOND_CANCELLED, THIRD_CANCELLED]) };
  await sync(context);
  assert.deepEqual(github.reruns, [[FIRST_CANCELLED], [SECOND_CANCELLED]]);
});

test("A11-618: after the reruns the bound allows, the board stops once, says so, and lists the pull request in the ticket path's words, after the limit", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  github.feedback = { [DEPENDABOT]: stuck([SECOND_CANCELLED, THIRD_CANCELLED]) };
  await sync(context);
  assert.equal(github.reruns.length, MAX_CANCELLED_RERUNS);
  github.feedback = { [DEPENDABOT]: stuck([THIRD_CANCELLED]) };
  const stopped = { url: DEPENDABOT, head: DEPENDABOT_HEAD, checks: ["gate"], stopped: true as const };
  const said = await logged(() => sync(context));
  assert.equal(github.reruns.length, MAX_CANCELLED_RERUNS, "the third cancelled run is not rerun");
  assert.ok(said.includes(cancelledRerunWords(stopped)), "the board says it stopped");
  assert.deepEqual(loadSignals(stateDirectory), [], "nothing is listed until the limit has passed");
  github.now = NOW + 21 * MIN;
  const again = await logged(() => sync(context));
  assert.equal(again, "", "and it says it only once");
  const [signal] = loadSignals(stateDirectory);
  assert.deepEqual([signal?.kind, signal?.since, signal?.target], ["ticketless-pull", NOW, DEPENDABOT]);
  assert.equal(signal?.reason, `a11ign/a11ign #5771 (no ticket holds it): is blocked behind a cancelled run of gate at 7a671e0f: cancelled 3 times, the board has stopped rerunning it; a new push or a rerun clears it`);
  assert.match(signal?.act ?? "", /reruns the cancelled run of the required check on https:\/\/github.com\/a11ign\/a11ign\/pull\/5771 by hand/);
  assert.equal(github.reruns.length, MAX_CANCELLED_RERUNS);
});

test("A11-618: a moved head starts the count again, and the stop is not listed for the new head", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  github.feedback = { [DEPENDABOT]: stuck([SECOND_CANCELLED, THIRD_CANCELLED]) };
  await sync(context);
  github.feedback = { [DEPENDABOT]: stuck([THIRD_CANCELLED]) };
  await sync(context);
  const NEW = "9999999999999999999999999999999999999999";
  github.states = { [DEPENDABOT]: approvedDependabot(NEW) };
  github.feedback = { [DEPENDABOT]: stuck([FIRST_CANCELLED], { head: NEW }) };
  github.now = NOW + 60 * MIN;
  await sync(context);
  assert.deepEqual(github.reruns.at(-1), [FIRST_CANCELLED], "the new head's cancelled run is rerun");
  assert.equal(github.reruns.length, MAX_CANCELLED_RERUNS + 1);
  assert.deepEqual(loadSignals(stateDirectory), []);
  assert.deepEqual(Object.values(loadRerunTries(stateDirectory)).map(({ head, taken }) => [head, taken]), [[NEW, 1]]);
});

test("A11-618: a refusal is logged with its reason and asked again, up to the bound", async () => {
  const github = dependabotWorld({ refusal: "run 49223292515 cannot be rerun" });
  const { context } = boardOf(github);
  const said = await logged(async () => { for (let sweep = 0; sweep < MAX_REFUSALS + 2; sweep++) await sync(context); });
  assert.equal(github.reruns.length, MAX_REFUSALS);
  assert.ok(said.includes(cancelledRerunWords({ url: DEPENDABOT, head: DEPENDABOT_HEAD, checks: ["gate"], refused: "run 49223292515 cannot be rerun" })));
});

test("A11-618: a host whose rerun throws is read as one that refused, and the sweep carries on", async () => {
  const github = dependabotWorld();
  const { context } = boardOf(github);
  (context.codeHost as RerunRunsStub).rerunRuns = async () => { throw new Error("gh exploded\nsecond line"); };
  const said = await logged(() => sync(context));
  assert.ok(said.includes("could not rerun it (gh exploded)"));
});

/** The cases that are not the one the board reruns: each reads what #5771 reads, except for one thing. */
const NOT_THE_CASE: readonly (readonly [string, PullFeedback, ReviewState?])[] = [
  ["not armed", stuck([FIRST_CANCELLED], { armed: false })],
  ["not BLOCKED", stuck([FIRST_CANCELLED], { blocked: false })],
  ["not approved at the head", stuck([FIRST_CANCELLED], { verdictAtHead: null })],
  ["a required run that is red, not cancelled (the host lists no cancelled run then)", stuck([], { failing: ["gate"], failedAt: NOW - 30 * MIN })],
  ["a draft", stuck([FIRST_CANCELLED]), { ...approvedDependabot(), view: { isDraft: true } }],
];

for (const [what, feedback, state] of NOT_THE_CASE) {
  test(`A11-618: ${what}: no rerun`, async () => {
    const github = dependabotWorld({ feedback: { [DEPENDABOT]: feedback }, ...(state === undefined ? {} : { states: { [DEPENDABOT]: state } }) });
    const { context, stateDir: stateDirectory } = boardOf(github);
    await sync(context);
    assert.deepEqual(github.reruns, []);
    assert.equal(existsSync(rerunTriesPath(stateDirectory)), false, "and nothing is kept");
  });
}

test("A11-618: a pull request a ticket's run holds is left to the ticket path", async () => {
  const github = dependabotWorld({ entries: [holding(DEPENDABOT)] });
  const { context } = boardOf(github);
  await sync(context);
  assert.deepEqual(github.reruns, []);
});

test("A11-618: an author outside the org gets no rerun", async () => {
  const github = dependabotWorld({ states: { [DEPENDABOT]: { ...approvedDependabot(), trust: "outside" } } });
  const { context } = boardOf(github);
  await sync(context);
  assert.deepEqual(github.reruns, []);
});

test("A11-618: feedback that could not be read takes no action and keeps what was kept and the last signal", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  const kept = loadRerunTries(stateDirectory);
  github.feedback = { [DEPENDABOT]: null };
  await sync(context);
  assert.equal(github.reruns.length, 1);
  assert.deepEqual(loadRerunTries(stateDirectory), kept);
  github.states = { [DEPENDABOT]: null };
  await sync(context);
  github.urls = null;
  await sync(context);
  assert.deepEqual(loadRerunTries(stateDirectory), kept, "an unread state and an unlisted repository keep it too");
});

test("A11-618: a host with no rerunRuns reruns nothing, and keeps no tries", async () => {
  const github = dependabotWorld({ rerunnable: false });
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  assert.equal(existsSync(rerunTriesPath(stateDirectory)), false);
});

test("A11-618: the tries survive a restart of the board, so the bound holds, and go with a pull request that is no longer listed", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  github.feedback = { [DEPENDABOT]: stuck([SECOND_CANCELLED, THIRD_CANCELLED]) };
  const restarted = { ...context } as PoolContext;
  await sync(restarted);
  github.feedback = { [DEPENDABOT]: stuck([THIRD_CANCELLED]) };
  await sync(restarted);
  assert.equal(github.reruns.length, MAX_CANCELLED_RERUNS);
  github.urls = [];
  await sync(restarted);
  assert.deepEqual(loadRerunTries(stateDirectory), {});
});

test("A11-618: a sweep that fails after a rerun has still kept it, so the next sweep does not rerun past the bound", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  const listed = context.codeHost.openPullUrlsOf.bind(context.codeHost);
  (context.codeHost as OpenPullUrlsStub).openPullUrlsOf = async (repository: string) => {
    if (repository === "a11ign/second") throw new Error("the list failed");
    return listed(repository);
  };
  await assert.rejects(syncTicketlessPulls(context, async () => [REPOSITORY, "a11ign/second"]), /the list failed/);
  assert.equal(github.reruns.length, 1);
  assert.deepEqual(Object.values(loadRerunTries(stateDirectory)).map(({ head, taken }) => [head, taken]), [[DEPENDABOT_HEAD, 1]]);
});

test("A11-618: a pull request that turns draft, or whose head reads as null, keeps what the board reran, so flipping it does not grant more reruns", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  await sync(context);
  const kept = loadRerunTries(stateDirectory);
  github.states = { [DEPENDABOT]: { ...approvedDependabot(), view: { isDraft: true } } };
  await sync(context);
  assert.deepEqual(loadRerunTries(stateDirectory), kept, "a draft");
  github.states = { [DEPENDABOT]: approvedDependabot() };
  github.feedback = { [DEPENDABOT]: stuck([SECOND_CANCELLED], { head: null }) };
  await sync(context);
  assert.deepEqual(loadRerunTries(stateDirectory), kept, "a head the host did not say");
  assert.equal(github.reruns.length, 1);
  github.entries = [holding(DEPENDABOT)];
  await sync(context);
  assert.deepEqual(loadRerunTries(stateDirectory), kept, "a pull request a ticket holds for a while");
});

test("A11-618: a review state and feedback read at different heads take no rerun: a push came between the reads", async () => {
  const github = dependabotWorld({ states: { [DEPENDABOT]: approvedDependabot("9999999999999999999999999999999999999999") } });
  const { context } = boardOf(github);
  await sync(context);
  assert.deepEqual(github.reruns, []);
});

test("A11-618: a tries file that cannot be read stops the reruns, says so, and leaves the A11-542 signals as that sweep writes them and the file untouched", async () => {
  const baseline = boardOf(world());
  await sync(baseline.context);
  const github = world();
  const { context, stateDir: stateDirectory } = boardOf(github);
  writeFileSync(rerunTriesPath(stateDirectory), "{");
  const said = await logged(() => sync(context));
  assert.match(said, /ticketless: the board's reruns of cancelled runs cannot be read, so it reruns none/);
  assert.deepEqual(loadSignals(stateDirectory), loadSignals(baseline.stateDir), "the signals are the ones a readable file gives, not frozen and not changed");
  assert.equal(loadSignals(stateDirectory).length, 1, "the A11-542 signal is still written");
  assert.equal(readFileSync(rerunTriesPath(stateDirectory), "utf8"), "{", "the file is left for a person");
  const stuckWorld = dependabotWorld();
  const other = boardOf(stuckWorld);
  writeFileSync(rerunTriesPath(other.stateDir), "{");
  await sync(other.context);
  assert.deepEqual(stuckWorld.reruns, []);
});

test("A11-618: tries kept for a repository whose list failed are matched without regard to the case of its name", async () => {
  const github = dependabotWorld();
  const { context, stateDir: stateDirectory } = boardOf(github);
  saveRerunTries(stateDirectory, { [DEPENDABOT]: { head: DEPENDABOT_HEAD, taken: 2, refused: 0, stopped: false } });
  (context.codeHost as OpenPullUrlsStub).openPullUrlsOf = async () => null;
  await syncTicketlessPulls(context, async () => ["A11ign/A11ign"]);
  assert.equal(loadRerunTries(stateDirectory)[DEPENDABOT]?.taken, 2);
});

test("HEY-410: a ticketless-pulls sweep the board's stop cut short leaves the stored signals as they were", async () => {
  const stateDirectory = temporaryDirectory("ticketless-pulls-stop-");
  const signal = { kind: "ticketless-pull" as const, key: null, reason: "kept from the last sweep", since: 0, act: "none", target: "a/b" };
  setSignals(stateDirectory, "ticketless-pulls", [signal]);
  const codeHost = { openPullUrlsOf: async () => { markBoardStopping(); return []; }, readOwnLogin: async () => "bot" };
  const context = { codeHost, reviewer: {}, settings: { stateDir: stateDirectory }, now: () => Date.UTC(2026, 11, 25) } as unknown as PoolContext;
  await takingStopBack(() => syncTicketlessPulls(context, async () => ["a/b", "c/d"]));
  assert.deepEqual(loadSignals(stateDirectory), [signal]);
});
