// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** The gate's orders for red checks: a settled-red pull request, the failing-checks prompt, the base tip, and the required-check names. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { reviewableHead } from "../../work-gate/causes/pr-reviews.ts";
import { anyChecksRed } from "../../work-gate/pr-state.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { requiredCheckNames, readBaseTip, baseTipWhenRed, greenUnheldPrNumbers as greenUnheldNumbers } from "../../work-gate/causes/pr-checks.ts";
import { redOnlyBySupersededRun } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { seedWorld, noGh, RED, PENDING, draft, decide } from "./gate-builders-fixture.ts";
import type { BaseTip } from "../../work-gate/pr-checks.types.ts";
import type { DecidedOrder, OrderCauseAndSession, OrderedCause, OrderSession } from "./index.types.ts";
import type { RedChecksOrder, RedOrderOptions } from "./failing-checks-orders.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("a settled-RED pull request is an order, routed by its own session label", () => {
  const pr = { ...draft(50, RED), isDraft: false, labels: [{ name: "session:worker-capture" }] };
  const orders = decide({ prs: [pr], readyRows: [] });
  assert.deepEqual(orders.map((o: OrderCauseAndSession) => [o.cause, o.session]),
    [["pr-checks-failing", "worker-capture"]],
    "#1650 sat BLOCKED on a failing changeset while the session named on its own label was idle, and the "
    + "gate called the queue quiet -- `checksSettledGreen` returned false and nothing read it");
});

test("a RED DRAFT counts too -- it can never reach the reviewer lane, which requires green", () => {
  const orders = decide({ prs: [draft(51, RED)], readyRows: [] });
  assert.deepEqual(orders.map((o: OrderedCause) => o.cause), ["pr-checks-failing"],
    "a red draft is not 'not ready yet', it is a branch whose author stopped");
});

test("an unlabelled red pull request falls to ceo, the last rung of ownerOfPr, rather than being dropped", () => {
  const pr = { ...draft(52, RED), isDraft: false, labels: [] };
  assert.deepEqual(decide({ prs: [pr], readyRows: [], ownerlessAsk: false })
    .map((o: OrderSession) => o.session), ["ceo"]);
});

test("checks still RUNNING are not red -- an unsettled build is nobody's job yet", () => {
  const pr = { ...draft(53, PENDING), isDraft: false, labels: [{ name: "session:worker-judge" }] };
  assert.deepEqual(decide({ prs: [pr], readyRows: [] }), [],
    "waking someone to fix a build that has not finished is how a gate becomes noise");
});

/**
 * ONLY A CHECK THAT CAN HOLD THE PULL REQUEST COUNTS AS RED.
 *
 * MEASURED 2026-09-19: `main`'s branch protection requires exactly one check, `required_status_checks:
 * ["gate"]`, and `gate` is an aggregator whose `needs` names the nine jobs that matter. `sweep` lives in
 * `auto-arm.yml` and is in nobody's `needs` -- it went red on #1750 at 14:34Z, the gate woke
 * `worker-capture` to "fix the cause on that branch", and #1750 MERGED FOUR MINUTES LATER at 14:38:46Z.
 * The check was genuinely red; the wake could never have been useful.
 * @param entries the check runs as a `[name, conclusion]` pair each
 */
const rollupOf = (entries: [string, string][]) => entries.map(([name, conclusion]) => ({
  __typename: "CheckRun", name, status: "COMPLETED", conclusion,
}));

test("a red check that cannot block the merge wakes nobody", () => {
  const pr = { number: 1750, isDraft: false, isCrossRepository: false, headRefOid: "7a9d8340aaaaaaaa", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "SUCCESS"], ["ts / run", "SUCCESS"], ["sweep", "FAILURE"]]) };
  const orders = decide({ prs: [pr], readyRows: [], required: ["gate"] }) as OrderCauseAndSession[];
  assert.deepEqual(orders.filter((o) => o.session === "worker-capture" || o.cause === "pr-checks-failing"), [],
    "sweep is in nobody's needs -- #1750 merged four minutes after this exact wake was sent");
  assert.deepEqual(orders.map((o) => [o.cause, o.session]), [["draft-awaiting-verdict", "reviewer-1750"]],
    "a11ign#3597: and the reviewer IS asked, which an unrequired red check no longer prevents");
});

test("a PR carrying none of the required checks is not reported as red", () => {
  const pr = { number: 99, isDraft: false, isCrossRepository: false, headRefOid: "aaaaaaaabbbbbbbb", author: { login: "x" },
    labels: [], comments: [], statusCheckRollup: rollupOf([["sweep", "FAILURE"]]) };
  assert.deepEqual(decide({ prs: [pr], readyRows: [], required: ["gate"] }), []);
});

/**
 * #1916: a superseded run's CANCELLED check is NO VERDICT while the replacement still runs (#1007's ruling).
 * The fixture is #1924's head `c0864658`, 2026-09-22: the required `gate` exists ONLY in the cancelled run
 * 35717172571, and the live run 35717174536's `ts / run` is still in progress.
 * @param live the live run's check entries, as GitHub reports them
 */
const cancelledGateWhile = (live: Record<string, unknown>) => ({ number: 1924, isDraft: false,
  headRefOid: "c0864658aaaaaaaa", author: { login: "x" }, labels: [{ name: "session:worker-capture" }],
  comments: [], statusCheckRollup: [
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED",
      detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717172571/job/1" },
    { __typename: "CheckRun", name: "ts / run", detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717174536/job/2",
      ...live },
  ] });

test("a CANCELLED required check wakes nobody while another run on the head is still going -- #1916", () => {
  const pr = cancelledGateWhile({ status: "IN_PROGRESS", conclusion: null });
  assert.deepEqual(decide({ prs: [pr], readyRows: [], required: ["gate"] }), [],
    "#1914 and #1924 both went CLEAN minutes after this exact wake was sent");
  assert.deepEqual(decide({ prs: [pr], readyRows: [], required: null }), [],
    "and the unreadable-required path agrees");
});

test("a real FAILURE beside a CANCELLED one is red even while something runs -- #1916", () => {
  const running = [{ name: "ts / run", status: "IN_PROGRESS" }];
  const cancelled = { name: "gate", status: "COMPLETED", conclusion: "CANCELLED" };
  const failed = { name: "changeset", status: "COMPLETED", conclusion: "FAILURE" };
  assert.equal(redOnlyBySupersededRun([cancelled], [cancelled, ...running]), true);
  assert.equal(redOnlyBySupersededRun([cancelled, failed], [cancelled, failed, ...running]), false,
    "only a cancellation is no-verdict; a failure has answered");
  assert.equal(redOnlyBySupersededRun([cancelled], [cancelled]), false, "nothing running: the last word");
  assert.equal(redOnlyBySupersededRun([], running), false, "no red at all is not this function's case");
});

/**
 * #2400: A HOLD IS AN ANSWER. #2376 carried `hold:product-manager` on purpose; the hold turned `deliberateRefusals`
 * red and `gate` with it, and the gate ordered `product-manager` to fix a cause it had itself placed -- 35 times,
 * then `needs:chairman`. The fixture is that PR's shape: no `session:` label and nobody else to name, so (#2941) the order would go to `ceo` -- and a hold
 * by ANY session is the answer for a PR nobody owns, which is what keeps #2376 quiet now that `product-manager` is not the addressee.
 */
const HELD_RED = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "SUCCESS"]] as [string, string][];

const heldPr = (labels: string[], checks: [string, string][] = HELD_RED) => ({ number: 2376, isDraft: true,
  headRefOid: "b7fd42fe00000000", author: { login: "x" }, labels: labels.map((name) => ({ name })), comments: [],
  statusCheckRollup: rollupOf(checks) });

const failingOrders = (pr: unknown, required: string[] | null) =>
  (decide({ prs: [pr], readyRows: [], required }) as DecidedOrder[])
    .filter((o) => o.cause === "pr-checks-failing");

test("a PR red ONLY from its addressee's own hold generates no failing-checks order -- #2400", () => {
  for (const required of [["gate"], null]) {
    assert.deepEqual(failingOrders(heldPr(["hold:product-manager"]), required), [],
      `hold:product-manager and only deliberateRefusals + gate red (required=${JSON.stringify(required)})`);
  }
});

/**
 * #2709: THE HOLD'S OWN RED MUST NOT BLOCK THE REVIEW QUESTION EITHER. `redOnlyFromHoldOf` (above) already
 * excuses a hold's own manufactured red from `pr-checks-failing`, keyed to ONE session -- the addressee.
 * `reviewableHead` asks a different question ("can anyone be asked for a verdict yet") and has no
 * addressee, so it needs the unkeyed form: ANY `hold:` label, not just a session-matching one. The fixture
 * is PR #2649's live shape: held by `orchestrator`, which is also its own `session:` label (so
 * `failingChecksOrder` reads the hold as its own answer and stays out of the way, the same as #2400's
 * fixture above), `deliberateRefusals` and `gate` red, everything else green.
 * @param checks the status checks of the PR, as `[name, conclusion]` pairs
 */
const holdOwnPr = (checks: [string, string][] = HELD_RED) => ({ number: 2649, isDraft: false,
  headRefOid: "2649cafe00000000", author: { login: "x" },
  labels: [{ name: "session:orchestrator" }, { name: "hold:orchestrator" }], comments: [],
  statusCheckRollup: rollupOf(checks) });

test("#2709: a hold's own manufactured red does not block the review question", () => {
  assert.equal(reviewableHead(holdOwnPr()), "2649cafe00000000",
    "settled green apart from the hold's own two jobs -- the review question can be asked");

  const [order, ...rest] = decide({ prs: [holdOwnPr()], readyRows: [] }) as OrderCauseAndSession[];
  assert.equal(rest.length, 0);
  assert.equal(order?.cause, "draft-awaiting-verdict",
    "end to end: draftOrder/perPullRequestOrders asks for a verdict rather than returning null at "
    + "`if (!head) return null`");
  assert.equal(order?.session, "reviewer-2649");

  assert.deepEqual(greenUnheldNumbers([holdOwnPr()], null), [],
    "a hold must keep stopping the merge -- mergeCandidates/greenUnheldPrs are unaffected by this fix");
});

test("#2709: a hold does not excuse a REAL red check outside HOLD_RED_JOBS from the review question", () => {
  const realRed: [string, string][] = [...HELD_RED, ["changeset", "FAILURE"]];
  assert.equal(reviewableHead(holdOwnPr(realRed)), null,
    "a genuine failure beside the hold's own two jobs still blocks the review question");
  const orders = decide({ prs: [holdOwnPr(realRed)], readyRows: [] }) as OrderedCause[];
  assert.ok(orders.every((o) => o.cause !== "draft-awaiting-verdict"),
    "no reviewer is asked while a real check is red");
});

test("the expensive question is asked only when something is red", () => {
  const green = { statusCheckRollup: rollupOf([["gate", "SUCCESS"]]) };
  const red = { statusCheckRollup: rollupOf([["gate", "FAILURE"]]) };
  const pending = { statusCheckRollup: [{ __typename: "CheckRun", name: "gate", status: "IN_PROGRESS" }] };
  assert.equal(anyChecksRed([green, pending]), false, "a healthy tick never pays the fourth call");
  assert.equal(anyChecksRed([green, red]), true);
  assert.equal(anyChecksRed([]), false);
});

/**
 * #2117: THE `pr-checks-failing` PROMPT CARRIES WHEN THE FAILING RUN STARTED AND WHETHER `main` MOVED
 * SINCE -- A FACT, NEVER A PREDICATE. #2087 (2026-09-23): the gate held `startedAt` and threw it away, and two
 * sessions reached opposite readings of one PR. The fixture is the row's own open-check.
 */
const RED_CI = { name: "ci", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:07:00Z" };

const REAL_RED_DRAFT = {
  number: 2087, isDraft: true, isCrossRepository: false, headRefOid: "06a5230817c14f3f6dedf986c7d722201e1333eb",
  statusCheckRollup: [RED_CI],
  author: { login: "worker-judge" }, comments: [], labels: [{ name: "session:worker-judge" }],
};

const TIP_AFTER = { sha: "b08d5486bcafe0000", date: "2026-09-23T09:15:13Z" };

const TIP_BEFORE = { sha: "a1a1a1a1bcafe0000", date: "2026-09-23T09:00:00Z" };

const strip = (o: RedChecksOrder) => ({ ...o, prompt: "" });

const redOrder = ({ baseTip, pr = REAL_RED_DRAFT }: RedOrderOptions = {}) =>
  (decide({ prs: [pr], readyRows: [], baseTip }) as RedChecksOrder[]).find((o) => o.cause === "pr-checks-failing") as RedChecksOrder;

test("the pr-checks-failing prompt states when the failing run started", () => {
  const order = redOrder({ baseTip: TIP_AFTER });
  assert.ok(order.prompt.includes("2026-09-23T09:07:00Z"), `the start time is in the prompt: ${order.prompt}`);
});

test("the prompt says main HAS moved when its tip is dated after the run started", () => {
  const { prompt } = redOrder({ baseTip: TIP_AFTER });
  assert.match(prompt, /`main` has MOVED since/);
  assert.ok(prompt.includes("b08d5486"), "it names the tip so a reader can `git log` it");
  assert.doesNotMatch(prompt, /has NOT moved/);
});

test("the prompt says main has NOT moved when its tip is no later than the run's start", () => {
  const { prompt } = redOrder({ baseTip: TIP_BEFORE });
  assert.match(prompt, /`main` has NOT moved since/);
  assert.doesNotMatch(prompt, /has MOVED/);
});

test("an unread tip or a missing start time is UNKNOWN, never `has not moved`", () => {
  for (const baseTip of [null, undefined]) assertUnreadTipIsUnknown(baseTip);
  const noStart = { ...REAL_RED_DRAFT, statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }] };
  const { prompt } = redOrder({ baseTip: TIP_AFTER, pr: noStart });
  assert.match(prompt, /carried no start time[^]*UNKNOWN/);
  assert.doesNotMatch(prompt, /has NOT moved|has MOVED/);
});

// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the gate passes null for a tip it did not read and other callers of `decide` leave it out, and the test passes both
function assertUnreadTipIsUnknown(baseTip: BaseTip | null | undefined) {
  const { prompt } = redOrder({ baseTip });
  assert.match(prompt, /NOT READ this tick[^]*UNKNOWN/, "an unread tip is not evidence that main stood still");
  assert.doesNotMatch(prompt, /has NOT moved|has MOVED/);
}

test("the start quoted is the NEWEST failing check's, so `moved since` holds for every red check", () => {
  const two = { ...REAL_RED_DRAFT, statusCheckRollup: [
    { name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:07:00Z" },
    { name: "ts / run", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:20:00Z" },
    { name: "lint", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-23T09:30:00Z" }] };
  const { prompt } = redOrder({ baseTip: TIP_AFTER, pr: two });
  assert.ok(prompt.includes("2026-09-23T09:20:00Z"), "a green check's later start is not the failing run's");
  assert.match(prompt, /has NOT moved/, "the tip at 09:15 precedes the 09:20 failing run");
});

test("the base having moved changes NO predicate: same session, subject, discriminator, causeKey", () => {
  const baseline = strip(redOrder({ baseTip: null }));
  for (const baseTip of [TIP_AFTER, TIP_BEFORE, undefined]) {
    assert.deepEqual(strip(redOrder({ baseTip })), baseline);
  }
  assert.deepEqual([baseline.cause, baseline.session, baseline.subject, baseline.discriminator],
    ["pr-checks-failing", "worker-judge", "pr-2087", "06a52308"]);
  assert.equal(baseline.causeKey, "worker-judge/pr-checks-failing/pr-2087/06a52308");
  const green = { ...REAL_RED_DRAFT, statusCheckRollup: [{ ...RED_CI, conclusion: "SUCCESS" }] };
  assert.equal(redOrder({ baseTip: TIP_AFTER, pr: green }), undefined, "a green PR gets no red order however far main moved");
});

/**
 * #3005: A RED PULL REQUEST THAT TURNS CONFLICTED AT THE SAME HEAD IS A NEW CAUSE. #2990 sat 63 minutes at one
 * `pr-checks-failing` key (delivered six times, owner idle) because a conflicting branch gets no `pull_request` run, so
 * the head and the red never changed while the work went from "fix the check" to "rebase".
 */
const MERGEABLE_2087 = { ...REAL_RED_DRAFT, mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE" };

const CONFLICTING_2087 = { ...REAL_RED_DRAFT, mergeStateStatus: "DIRTY", mergeable: "CONFLICTING" };

const MERGEABLE_KEY = "worker-judge/pr-checks-failing/pr-2087/06a52308";

test("#3005 a red CONFLICTING pull request is ordered with a prompt that names the conflict first", () => {
  const order = redOrder({ baseTip: null, pr: CONFLICTING_2087 });
  assert.equal(order.cause, "pr-checks-failing");
  assert.equal(order.session, "worker-judge", "same owner: only the cause changed");
  assert.match(order.prompt, /conflict/i);
  assert.ok(order.prompt.indexOf("CONFLICTS") < order.prompt.indexOf("WHICH FIX"), "the rebase is named before the triage");
  assert.doesNotMatch(redOrder({ baseTip: null, pr: MERGEABLE_2087 }).prompt, /conflict/i, "POSITIVE CONTROL: a mergeable red PR says nothing of it");
});

test("#3005 the conflicted key differs from the mergeable key, and the mergeable key is today's literal", () => {
  assert.equal(redOrder({ baseTip: null, pr: MERGEABLE_2087 }).causeKey, MERGEABLE_KEY, "a conflict-free red PR keeps its key byte for byte");
  assert.equal(redOrder({ baseTip: null, pr: REAL_RED_DRAFT }).causeKey, MERGEABLE_KEY, "and so does one that carries no merge fields at all (UNKNOWN)");
  assert.equal(redOrder({ baseTip: null, pr: CONFLICTING_2087 }).causeKey, `${MERGEABLE_KEY}/conflicting`);
});

const quiet = () => { throw new Error("nothing may be typed into a session in this test"); };

test("#3005 through deliver: an order sent at the mergeable key is sent again once the PR conflicts at the same head", () => {
  const atCap = new Map([[MERGEABLE_KEY, MAX_DELIVERIES]]);
  const before = deliver([redOrder({ baseTip: null, pr: MERGEABLE_2087 })], { agents: [], roster: [] }, { counts: atCap, run: quiet });
  assert.equal(before.stuck.length, 1, "POSITIVE CONTROL: at the cap the mergeable key is stuck, as in #2990");
  const after = deliver([redOrder({ baseTip: null, pr: CONFLICTING_2087 })], { agents: [], roster: [] }, { counts: atCap, run: quiet });
  assert.deepEqual(after.stuck, [], "the same head, now conflicted, is a fresh key with a fresh count");
});

test("the prompt names BOTH regimes and chooses neither", () => {
  for (const baseTip of [TIP_AFTER, TIP_BEFORE, null]) assertPromptNamesBothRegimes(baseTip);
});

// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the gate passes null for a tip it did not read and other callers of `decide` leave it out, and the test passes both
function assertPromptNamesBothRegimes(baseTip: BaseTip | null | undefined) {
  const { prompt } = redOrder({ baseTip });
  assert.match(prompt, /stale merge ref[^]*PUSH or `update-branch`/, "regime 1: a push clears it");
  assert.match(prompt, /`gh run rerun` reuses the same merge ref and cannot clear it/);
  assert.match(prompt, /could not ASK[^]*`gh run rerun`[^]*nothing to push/, "regime 2: a re-run clears it");
  assert.match(prompt, /does not choose/, "and it says so, naming what decides");
  assert.match(prompt, /what the failing assertion names/);
}

const UNREADABLE_REQUIRED_SOURCES = Object.entries({ "no source gives a list": null, "an EMPTY required set": [] });

test("readBaseTip reads main's tip from the code host, and fails OPEN and LOUDLY on every unusable answer", () => {
  const world = seedWorld();
  world.gate.mainTip = TIP_AFTER;
  assert.deepEqual(readBaseTip(noGh), TIP_AFTER);
  const logged: string[] = [];
  const log = (line: string) => { logged.push(line); };
  world.failures.set("mainTipOf", new Error("HTTP 403\nrate limit"));
  assert.equal(readBaseTip(noGh, log), null);
  assert.match(logged[0], /CANNOT READ main's tip[^]*HTTP 403/);
  world.failures.clear();
  world.gate.mainTip = null;
  assert.equal(readBaseTip(noGh, log), null);
  world.gate.mainTip = { sha: "abc", date: "yesterday" };
  assert.equal(readBaseTip(noGh, log), null,
    "an unparseable date must not be compared -- NaN > NaN is false, which would read as `not moved`");
  world.gate.mainTip = { date: TIP_AFTER.date } as never;
  assert.equal(readBaseTip(noGh, log), null);
  for (const sha of ["", "not-a-sha", "abc", 12345]) {
    world.gate.mainTip = { sha, date: TIP_AFTER.date } as never;
    assert.equal(readBaseTip(noGh, log), null,
      `a tip whose sha is ${JSON.stringify(sha)} is unusable, so the prompt says UNKNOWN rather than quoting a blank`);
  }
});

test("the tip is read ONLY on a red tick, and declared in GH_READS beside requiredCheckNames", () => {
  const world = seedWorld();
  let reads = 0;
  let tip: typeof TIP_AFTER | null = TIP_AFTER;
  const countedTip = () => {
    reads += 1;
    return tip;
  };
  Object.defineProperty(world.gate, "mainTip", { get: countedTip, set: (value) => { tip = value; }, configurable: true });
  const green = { ...REAL_RED_DRAFT, statusCheckRollup: [{ ...RED_CI, conclusion: "SUCCESS" }] };
  assert.equal(baseTipWhenRed([green], noGh), null);
  assert.equal(baseTipWhenRed([], noGh), null);
  assert.equal(reads, 0, "a healthy tick pays nothing");
  assert.deepEqual(baseTipWhenRed([REAL_RED_DRAFT], noGh), TIP_AFTER);
  assert.equal(reads, 1, "a red tick pays exactly one call");
  assert.ok(GH_READS.conditionalOnRedBase.includes("readBaseTip"));
  assert.ok(GH_READS.unconditional.every((r: string) => !r.includes("readBaseTip")), "never unconditional");
});

/**
 * FAILING OPEN IN SILENCE IS INDISTINGUISHABLE FROM NEVER HAVING WORKED -- #2106.
 *
 * `requiredCheckNames` returned `null` on EVERY tick from the day #1750 shipped until 2026-09-23, and the only sign was a bare `gh: Not Found (HTTP 404)` on stderr beside an exit 0. Four days of a dead optimisation.
 * There was never a correctness bug: the fallback counts every check, so no red pull request went unreported. What was lost is the saving, and nothing said so.
 *
 * THE TEST DRIVES THE UNREADABLE CASE AND ASSERTS BOTH HALVES, because `null` alone is what the old code already did. Only the report is new, and a test that checked the `null` would pass against the defect.
 * Which endpoints the code host asks, how it unions the rulesets' lists and what its own report quotes are the plugin's (`plugins/github/rows/required-contexts.test.ts`, moved there with the reader, #5020 and #2331).
 */
const requiredWithLog = () => {
  const lines: string[] = [];
  const required = requiredCheckNames(noGh, (line) => { lines.push(line); });
  return { required, lines };
};

test("requiredCheckNames: the contexts the code host reads are returned and say NOTHING; none readable is null with ONE report that names what the gate does about it -- #2106, #2331, #5020", () => {
  const world = seedWorld();
  world.gate.requiredChecks = ["gate", "verify"];
  const healthy = requiredWithLog();
  assert.deepEqual(healthy.required, ["gate", "verify"], "the successful read is unchanged");
  assert.deepEqual(healthy.lines, [], "a gate that CAN read the contexts says NOTHING: the report cannot become tick noise on a healthy gate");
  for (const [name, contexts] of UNREADABLE_REQUIRED_SOURCES) {
    world.gate.requiredChecks = contexts;
    assertUnreadableRequiredChecks(name);
  }
});

function assertUnreadableRequiredChecks(name: string) {
  const unreadable = requiredWithLog();
  assert.equal(unreadable.required, null, `${name}: unknown, never [] (which would read as "nothing blocks a merge")`);
  assert.equal(unreadable.lines.length, 1, name);
  assert.match(unreadable.lines[0], /^CANNOT READ the required checks: /, name);
  assert.match(unreadable.lines[0], /Falling back to EVERY check on the head/, `${name}: the consequence is part of the report`);
}
