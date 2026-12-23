// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Pure: `decide` and `partitionUnclaimed` over in-memory rows, pull requests and an injected roster; nothing here reads GitHub (A11-160 step 6: the readers' tests run on the fake code host's rows).
/**
 * #1602: THE WORK-GATE SUBTESTS THAT READ A11IGN'S OWN CHECKOUT, NOT THE FIXTURE PROJECT.
 *
 * `work-gate.test.ts` is pointed at `src/packaging/fixtures/project-tree/` by the row-1602 Acceptance. The tests here
 * read a fact that tree cannot supply -- its git index (`declaredRegionFiles` reads `git ls-files`, and the Acceptance
 * copies the tree without staging it), a11ign's roster (`worker-capture`), its CI job names (`ci.yml`), its shipped units,
 * or the text of a role brief. Each is moved here whole, byte-for-byte, with the reader named in
 * `docs/project-tree-dependency.md`. Against a11ign's checkout they run; against the fixture each one skips with
 * the reason `SKIP_FIXTURE` names (#1651), and nothing is weakened. The runner serves the fixture whatever `ATOMAUT_HOST` names (HEY-74,
 * `src/test-host.ts`), so they run only when `ATOMAUT_TEST_PROJECT_TREE` names a11ign's checkout (HEY-76). The imports after the tests run nothing on import, so the `no-token` promise holds, and the `beforeEach` clears the process-wide refusal a rate-limit fake would leave behind.
 */
/**
 * #912: THE TICK IS A SCRIPT, AND THESE ARE THE ANSWERS IT MUST NOT GET WRONG.
 *
 * Six sessions each held a standing cron and woke every 10-30 minutes to ask a question one API call
 * answers -- 672 model turns a day, most finding nothing, which exhausted a weekly allowance in three
 * days. `work-gate.ts` is that question, asked for free. So the failures that matter here are the ones
 * that would either put the org back to sleep or wake all of it:
 *
 * A REFUSED READ MUST NEVER READ AS QUIET. Both readers return `null` for a refusal and never `[]`
 * (#1286's rule, and its reason: a refused `gh` exits non-zero with EMPTY stdout, so `[]` reports "nothing
 * is queued" and the org acts on it). The positive control is that an empty queue still returns `[]` and
 * still means quiet -- a reader answering `refused` whenever unsure blocks every quiet morning.
 *
 * AND THE POSITIVES ARE NOT OPTIONAL, for `review-verdict.test.ts`'s reason one level up: a `decide` that
 * returned `[]` for everything satisfies every "no order" case perfectly and would wake nobody, ever.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shippedUnits } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { decide as decideOnHost } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { CAUSES, START_CAUSES } from "../cause-declaration.ts";
import { comparablePrFiles } from "../work-gate/vocabulary.ts";
import { blockingChecks } from "../work-gate/pr-state.ts";
import { partitionUnclaimed } from "../work-gate/causes/rows-claims.ts";
import { HOLD_RED_JOBS } from "../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../ticket-port/rows-by-label.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { PROJECT_TREE_ENV } from "../test-host-project-tree.ts";
beforeEach(() => forgetRefusedReads());
afterEach(() => forgetActivation());

/**
 * #1651: these subtests read a11ign's own checkout -- its roster, its cause plugins, its CI job names, its shipped host units and its role
 * briefs (docs/project-tree-dependency.md, row 1651). The fixture project carries none of them, so they skip there and run wherever the
 * tracked `packages/` tree is present.
 *
 * HEY-76: a checkout named on purpose that is not a11ign's would skip every one of them and pass, so the "RAN" test below fails there instead. The
 * variable is in that test's NAME because rstest lists a skipped test by name and drops its reason.
 */
const NOT_A11IGN = "the fixture project is not a11ign's checkout: these read a11ign's roster (worker-capture, worker-5, worker-2879), its fleet-batch-due cause, its ci.yml, its shipped host units or a role brief, none of which the fixture tree carries"
  + `: run these with ${PROJECT_TREE_ENV}=<a checkout of the project> (docs/project-tree-dependency.md)`;
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false : NOT_A11IGN;

test(`the a11ign readers RAN: the checkout ${PROJECT_TREE_ENV} names carries packages/`, { skip: process.env[PROJECT_TREE_ENV] ? false : `${PROJECT_TREE_ENV} is unset: ${NOT_A11IGN}` }, () => {
  assert.ok(trackedTopLevelDirs().includes("packages"), `${PROJECT_TREE_ENV} is set but the checkout it names tracks no packages/: the a11ign readers skipped`);
});
import { deliver } from "../wake/fyi-queue.ts";
import { escalateStuck } from "../wake/merge-queue-wait.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";


const priorityRow = (n: number, ...extra: string[]) =>
  ({ number: n, labels: [{ name: "ready" }, ...extra.map((e) => ({ name: e }))] });
const offered = (rows: unknown[], extra = {}) =>
  decide({ prs: [], readyRows: rows, ...extra })
    .filter((o: { cause: string }) => o.cause === "ready-row-unclaimed")
    .map((o: { subject: string }) => o.subject);


test("#2296: the label reorders offers and does NOT grant a claim -- a shelved `priority` row stays shelved", () => {
  const shelved = { ...regionRow(1452, ".github/workflows/release.yml"),
    labels: [{ name: "ready" }, { name: "priority" }] };
  assert.deepEqual(offered([shelved], { prFiles: [prTouching(1695, ".github/workflows/release.yml")] }), []);
  const held = priorityRow(1453, "priority", "in-progress");
  assert.deepEqual(offered([held]), []);
});






/**
 * A ready row whose body declares `region` as its one Region file.
 * @param n the row's number
 * @param region the file the row's Region names
 * @param extra the labels the row carries beside `ready`
 */
const regionRow = (n: number, region: string, extra: string[] = []) =>
  ({ number: n, body: `## Region\n\n- \`${region}\`\n\n## Acceptance\n\nnone\n\n## Open-check\n\nnone\n`,
    labels: [{ name: "ready" }, ...extra.map((e) => ({ name: e }))] });

/**
 * The one file the B4 overlap tests contend over. It must sit under a top-level directory the tree it runs in tracks,
 * and that is TWO trees: this repository (`docs`, `src`, `host`) and a11ign's, where CI copies the tool under
 * `packages/agent-org` (`docs`, `packages`, `.claude`). `docs/` is the one both have. `declaredRegionFiles` derives its
 * recognised prefixes from `git ls-files` (#1158), so a Region naming `.claude/...` or `packages/...` declares NOTHING
 * when run from this repository, and a row declaring nothing overlaps nothing. The "offered" assertions then pass for
 * that reason, and the "shelved" twins fail (#3073).
 */
const SHARED_FILE = "docs/messaging.md";

const prTouching = (n: number, ...files: string[]) => ({ number: n, files, changedFiles: files.length });

test("a row whose Region overlaps an open PR is NOT offered -- B4 would only refuse the claim", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")],
    prFiles: [prTouching(1695, ".github/workflows/release.yml")] });
  assert.deepEqual(orders.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed"), [],
    "offering it costs a whole session turn to reach the answer this comparison already has");
});

test("the SAME row IS offered when no open PR touches its Region", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")],
    prFiles: [prTouching(1695, "packages/lab/src/packaging/something.test.ts")] });
  assert.deepEqual(orders.map((o: { subject: string }) => o.subject), ["row-1452"]);
});


test("NO REGION is cannot-ask, not no-overlap -- the row is still offered, as row-claim would grant it", () => {
  const row = { number: 77, labels: [{ name: "ready" }], body: "a row with no template fields at all" };
  const orders = decide({ prs: [], readyRows: [row],
    prFiles: [prTouching(1695, ".github/workflows/release.yml")] });
  assert.deepEqual(orders.map((o: { subject: string }) => o.subject), ["row-77"],
    "row-claim skips B4 on a Region-less row rather than refusing it; disagreeing here would shelve "
    + "rows the claim would grant, and nothing would ever say so");
});

test("a TRUNCATED pull-request file list is dropped from the comparison, never read as an overlap", () => {
  const raw = [{ number: 1695, changedFiles: 113, files: [{ path: ".github/workflows/release.yml" }] }];
  assert.deepEqual(comparablePrFiles(raw), [], "113 changed files, 1 listed -- not comparable");
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")],
    prFiles: comparablePrFiles(raw) });
  assert.deepEqual(orders.map((o: { subject: string }) => o.subject), ["row-1452"],
    "the gate fails open and row-claim still refuses at claim time -- shelving can only ever REMOVE a "
    + "wake that would have ended in a refusal");
});


const prClosingRow = (n: number, closes: number[], ...files: string[]) =>
  ({ number: n, files, changedFiles: files.length, closes });

test("#2101 a row is OFFERED although an open PR holds its whole Region, when that PR declares `Closes #<row>`", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(2076, SHARED_FILE)],
    prFiles: [prClosingRow(2077, [2076], SHARED_FILE)] });
  assert.deepEqual(orders.map((o: { subject: string }) => o.subject), ["row-2076"],
    "a row and its own pull request are one piece of work, and one piece of work cannot collide with itself");
});

test("#2101 NEGATIVE: the same row is still SHELVED behind a PR declaring another row, and behind one " +
  "declaring nothing -- B4 stays unconditional about two SESSIONS in one file", () => {
  const row = regionRow(2076, SHARED_FILE);
  const other = decide({ prs: [], readyRows: [row],
    prFiles: [prClosingRow(2077, [2084], SHARED_FILE)] });
  assert.deepEqual(other.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed"), []);
  const undeclared = decide({ prs: [], readyRows: [row],
    prFiles: [prTouching(2077, SHARED_FILE)] });
  assert.deepEqual(undeclared.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed"), []);
});

test("#2101 the shelving REPORT names the same two, and stops naming the row's own PR", () => {
  const row = regionRow(2076, SHARED_FILE);
  assert.deepEqual(partitionUnclaimed([row],
    [prClosingRow(2077, [2076], SHARED_FILE)]).blocked, [],
  "a row withheld with no session able to unblock it is the deadlock itself");
  const [withheld] = partitionUnclaimed([row],
    [prTouching(2077, SHARED_FILE)]).blocked;
  assert.match(withheld.reason, /overlaps #2077/);
});



const HELD_REGION = SHARED_FILE;
const edgeRow = (n: number, ...blockers: number[]) =>
  ({ number: n, labels: [{ name: "in-progress" }], blockedBy: { nodes: blockers.map((number) => ({ number, state: "OPEN" })) } });
/**
 * A held pull request on the region, closing `closes`, as #2376 was.
 * @param closes the numbers of the rows it closes
 */
const heldPrClosing = (closes: number[]) => ({ ...prClosingRow(2376, closes, HELD_REGION), held: true });
/**
 * The same pull request on the same region with no `hold:` label on it.
 * @param closes the numbers of the rows it closes
 */
const unheldPrClosing = (closes: number[]) => ({ ...prClosingRow(2376, closes, HELD_REGION), held: false });
/**
 * The rows the gate shelves, by number. It must give the verdicts `fileOverlapReason` gives at claim time, or it shelves what the claim would grant.
 * @param row the ready row being offered
 * @param prFiles the open pull requests and the files each one changes
 * @param openRows the open rows, which say what a held pull request waits on
 */
const shelved = (row: unknown, prFiles: { number: number; files: string[]; changedFiles: number }[], openRows: unknown[]) =>
  partitionUnclaimed([row], prFiles, { openRows }).blocked.map((b: { number: number }) => b.number);

test("#2493 THE POSITIVE: a held PR whose every closed row is blockedBy the asking row does not shelve it", () => {
  const row = regionRow(2399, HELD_REGION);
  const openRows = [edgeRow(2359, 2399)];
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], openRows), []);
  const orders = decide({ prs: [], readyRows: [row], prFiles: [heldPrClosing([2359])], openRows });
  assert.deepEqual(orders.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed")
    .map((o: { subject: string }) => o.subject), ["row-2399"], "offered, as `row-claim` would grant it");
});

test("#2493 NEGATIVES, through the gate: no edge, an edge to another row, no hold, and an unread row all SHELVE", () => {
  const row = regionRow(2399, HELD_REGION);
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], [edgeRow(2359)]), [2399], "held, no edge");
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], [edgeRow(2359, 2084)]), [2399], "an edge to ANOTHER row");
  assert.deepEqual(shelved(row, [unheldPrClosing([2359])], [edgeRow(2359, 2399)]), [2399], "an edge but no `hold:`");
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], []), [2399], "the closed row is not among those read: not excluded");
  assert.deepEqual(partitionUnclaimed([row], [heldPrClosing([2359])]).blocked.map((b: { number: number }) => b.number),
    [2399], "`openRows` absent excludes nothing, so every caller that does not pass it is unchanged");
  assert.match(partitionUnclaimed([row], [unheldPrClosing([2359])], { openRows: [edgeRow(2359, 2399)] }).blocked[0].reason,
    /overlaps #2376/);
});

test("#2493 a held PR closing NOTHING, or closing TWO rows with one edge missing, still shelves", () => {
  const row = regionRow(2399, HELD_REGION);
  assert.deepEqual(shelved(row, [heldPrClosing([])], [edgeRow(2359, 2399)]), [2399], "`Closes: none` waits on nothing");
  assert.deepEqual(shelved(row, [heldPrClosing([2359, 2360])], [edgeRow(2359, 2399), edgeRow(2360, 2084)]), [2399]);
  assert.deepEqual(shelved(row, [heldPrClosing([2359, 2360])], [edgeRow(2359, 2399), edgeRow(2360, 2399)]), [],
    "the control: with both edges present the same PR is excluded");
});


test("#2493: product-manager's brief says `SOLE HOLDER IS A HELD PR`, and what to read next, in ONE bullet", { skip: SKIP_FIXTURE }, () => {
  const brief = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/product-manager.md"), "utf8");
  const start = brief.indexOf("- **A ready audit that names a B4 holder");
  assert.ok(start >= 0, "the bullet is gone");
  const bullet = brief.slice(start, brief.indexOf("\n- **", start + 1));
  assert.match(bullet, /`SOLE HOLDER IS A HELD PR`/);
  assert.match(bullet, /only holder carries `hold:`/, "the condition that makes the line true");
  assert.match(bullet, /FIRST audit/, "the point of the row: the cycle is named at the first reading, not the fifth");
  assert.match(bullet, /--add-blocked-by/, "and the remedy is the edge, which is data, not a comment");
});


test("prFiles omitted means no overlap is KNOWABLE, so every row is offered exactly as before", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")] });
  assert.deepEqual(orders.map((o: { subject: string }) => o.subject), ["row-1452"],
    "a caller that cannot read files must never be worse off than one that never asked");
});

test("the empty-shelf order says WHY the pool is empty, and BLOCKED is not the same as LANED", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1320, ".github/workflows/release.yml")],
    promotableRows: [{ number: 800, labels: [{ name: "backlog" }] }],
    prFiles: [prTouching(1695, ".github/workflows/release.yml")] });
  const [shelf] = orders.filter((o: { cause: string }) => o.cause === "ready-queue-empty");
  assert.match(shelf.prompt, /1 unlaned row\(s\) blocked \(#1320: overlaps #1695/);
  assert.doesNotMatch(shelf.prompt, /belong to a lane/,
    "no row here is laned -- saying so sends product-manager to an owner who has nothing to answer");
  assert.match(shelf.prompt, /NOT rows to promote past/,
    "a blocked row is waiting on a pull request; promoting over the same files just moves the refusal");
});




test("every cause is classified as START or FINISH -- a new one cannot default into a window", { skip: SKIP_FIXTURE }, () => {
  const finish = CAUSES.filter((c: string) => !START_CAUSES.includes(c)).sort();
  assert.deepEqual([...START_CAUSES].sort(),
    ["blocked-unexaminable", "epic-finished", "epic-unfiled", "fleet-batch-due",
      "lane-backlog-unpromoted", "org-stalled", "ready-queue-empty", "ready-row-unclaimed",
      "unclaimed-blocker-cleared"]);
  assert.deepEqual(finish, ["answer-given", "answer-label-unexplained", "answer-owed", "awaiting-evidence-stale", "backlog-aged-unpromoted", "blocker-cleared", "chairman-answered", "chairman-blocked",
    "claim-stalled", "claimed-row-amended", "closes-unresolved-repo-wide", "disk-headroom-low", "draft-awaiting-verdict", "draft-convinced-not-ready", "hold-holder-idle", "host-units-stale",
    "lab-job-finished", "org-health", "org-retrospective", "pr-approval-not-counted", "pr-checks-failing", "pr-codeowner-review-missing", "pr-green-unarmed", "pr-merge-conflict", "pr-review-blocked", "primary-stale", "ready-row-incomplete", "ready-row-unclaimable", "ready-rows-untiered", "repeating-log-line", "reviewer-auth-failed",
    "row-branch-unshipped", "row-call-count-signal", "row-closed-under-open-half", "row-off-board", "tick-overran", "trunk-red", "verdict-comment-unreviewed", "verdict-not-convinced",
    "verified-close"]);
  for (const cause of START_CAUSES) {
    assert.ok(CAUSES.includes(cause), `${cause} is withheld by a drain but no longer exists`);
  }
});




/**
 * The check runs of a pull request, from `[name, conclusion]` pairs, as GitHub's rollup reports them.
 * @param entries the check runs to build, each a name and its conclusion
 */
const rollupOf = (entries: [string, string][]) => entries.map(([name, conclusion]) => ({
  __typename: "CheckRun", name, status: "COMPLETED", conclusion,
}));


test("a red check that CAN block the merge still wakes its session", { skip: SKIP_FIXTURE }, () => {
  const pr = { number: 1650, isDraft: false, isCrossRepository: false, headRefOid: "deadbeefcafe0000", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "FAILURE"], ["sweep", "SUCCESS"]]) };
  const [order] = decide({ prs: [pr], readyRows: [], required: ["gate"] }) as { cause: string,
    session: string }[];
  assert.equal(order.cause, "pr-checks-failing");
  assert.equal(order.session, "worker-capture", "and it goes to the session named on the PR");
});

test("#2538 the pr-checks-failing order keeps its (a)/(b)/(c) triage and drops the tail the preamble already says", { skip: SKIP_FIXTURE }, () => {
  const pr = { number: 1650, isDraft: false, isCrossRepository: false, headRefOid: "deadbeefcafe0000", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "FAILURE"]]) };
  const [order] = decide({ prs: [pr], readyRows: [], required: ["gate"] }) as { prompt: string }[];
  for (const kept of ["(a) a real defect on your branch", "(b) a run that tested a `main` since fixed", "(c) a check that could not ASK"]) {
    assert.ok(order.prompt.includes(kept), `the triage is useful and stays: ${kept}`);
  }
  assert.ok(order.prompt.endsWith("Read the failing job to see which."), "and the order now ends where the triage does");
  assert.doesNotMatch(order.prompt, /nobody answers|not yours to fix/, "the closing 'say so on the PR' repeated the preamble");
});

test("an UNREADABLE required set counts every check, exactly as before it existed", { skip: SKIP_FIXTURE }, () => {
  const pr = { number: 1750, isDraft: false, isCrossRepository: false, headRefOid: "7a9d8340aaaaaaaa", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "SUCCESS"], ["sweep", "FAILURE"]]) };
  const orders = decide({ prs: [pr], readyRows: [], required: null });
  assert.equal(orders.length, 1, "fail OPEN: an unreadable required set must never silence a red PR");
  assert.deepEqual(blockingChecks([{ name: "sweep" }], null), [{ name: "sweep" }],
    "null considers everything");
  assert.deepEqual(blockingChecks([{ name: "sweep" }, { name: "gate" }], ["gate"]), [{ name: "gate" }]);
});


/**
 * A pull request whose required `gate` was CANCELLED by a superseding run; a cancelled check gives no verdict while that run is still going.
 * @param live the replacement run's check fields, such as its status and conclusion
 */
const cancelledGateWhile = (live: Record<string, unknown>) => ({ number: 1924, isDraft: false,
  headRefOid: "c0864658aaaaaaaa", author: { login: "x" }, labels: [{ name: "session:worker-capture" }],
  comments: [], statusCheckRollup: [
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED",
      detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717172571/job/1" },
    { __typename: "CheckRun", name: "ts / run", detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717174536/job/2",
      ...live },
  ] });


test("a CANCELLED required check with nothing else running is still red and still reaches its author", { skip: SKIP_FIXTURE }, () => {
  const settled = cancelledGateWhile({ status: "COMPLETED", conclusion: "SUCCESS" });
  const [order] = decide({ prs: [settled], readyRows: [], required: ["gate"] }) as { cause: string,
    session: string }[];
  assert.equal(order?.cause, "pr-checks-failing", "nothing is in flight, so nobody else will ever answer it");
  assert.equal(order.session, "worker-capture");
});


/** The checks a held pull request shows: a deliberate refusal and the gate fail, and `ts / run` passes. */
const HELD_RED = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "SUCCESS"]] as [string, string][];
/**
 * A draft pull request with `labels`, showing `checks`. A hold on a pull request nobody owns answers its red checks, so no order goes out while it stands.
 * @param labels the label names the pull request carries, holds included
 * @param checks the check runs as `[name, conclusion]` pairs
 */
const heldPr = (labels: string[], checks: [string, string][] = HELD_RED) => ({ number: 2376, isDraft: true,
  headRefOid: "b7fd42fe00000000", author: { login: "x" }, labels: labels.map((name) => ({ name })), comments: [],
  statusCheckRollup: rollupOf(checks) });
const failingOrders = (pr: unknown, required: string[] | null) =>
  (decide({ prs: [pr], readyRows: [], required }) as { cause: string, session: string, causeKey: string, prompt: string }[])
    .filter((o) => o.cause === "pr-checks-failing");


test("the same two red jobs WITHOUT the hold still order -- the null is the exemption, not an empty rollup", { skip: SKIP_FIXTURE }, () => {
  for (const required of [["gate"], null]) {
    const [order, ...rest] = failingOrders(heldPr([]), required);
    assert.equal(rest.length, 0);
    assert.equal(order?.session, "ceo");
    assert.equal(order?.causeKey, "ceo/pr-checks-failing/pr-2376/b7fd42fe");
  }
});

test("a THIRD red job ends the exemption, so a real failure under a hold still reaches its session", { skip: SKIP_FIXTURE }, () => {
  const real: [string, string][] = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]];
  for (const required of [["gate"], null]) {
    const [order] = failingOrders(heldPr(["hold:product-manager"], real), required);
    assert.equal(order?.causeKey, "ceo/pr-checks-failing/pr-2376/b7fd42fe",
      `required=${JSON.stringify(required)}: with gate the only REQUIRED check, reading the blocking set alone `
      + "would have called this the hold's doing");
  }
  const noHoldRed: [string, string][] = [["gate", "FAILURE"], ["changeset", "FAILURE"]];
  assert.equal(failingOrders(heldPr(["hold:product-manager"], noHoldRed), ["gate"]).length, 1,
    "a hold does not excuse a red gate whose cause is not the hold (deliberateRefusals is green here)");
});

test("ANY session's hold answers a PR red only from it, the owner's too -- #2993 narrows #2400's clause 1", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(failingOrders(heldPr(["hold:ceo"]), ["gate"]), [], "unowned and held by ceo, who is the last answer");
  assert.deepEqual(failingOrders(heldPr(["hold:worker-9"]), ["gate"]), [], "unowned and held by somebody: that is the answer");
  const labelled = (labels: string[], checks: [string, string][] = HELD_RED) => heldPr(["session:worker-5", ...labels], checks);
  const real: [string, string][] = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]];
  for (const required of [["gate"], null]) {
    const where = `required=${JSON.stringify(required)}`;
    assert.deepEqual(failingOrders(labelled(["hold:ceo"]), required), [], `(1) worker-5's PR held by ceo ${where}`);
    assert.deepEqual(failingOrders(labelled(["hold:product-manager"]), required), [], `(1) held by product-manager ${where}`);
    assert.deepEqual(failingOrders(labelled(["hold:worker-5"]), required), [], `worker-5 holding its own PR ${where}`);
    assert.deepEqual(failingOrders(labelled(["hold:ceo", "hold:worker-5"]), required), [], `two holders ${where}`);
    const [order, ...rest] = failingOrders(labelled(["hold:ceo"], real), required);
    assert.equal(rest.length, 0);
    assert.equal(order?.session, "worker-5", `(2) a real ts / run failure under a foreign hold ${where}`);
    assert.equal(failingOrders(labelled([]), required)[0]?.session, "worker-5", `(3) no hold ${where}`);
  }
});

test("a rowOwner-routed PR under any hold generates no order; a third red job or no hold brings it back -- #2935/#2993", { skip: SKIP_FIXTURE }, () => {
  const routed = (labels: string[], checks: [string, string][] = HELD_RED) =>
    ({ ...heldPr(labels, checks), rowOwner: { session: "worker-2879", row: 2879, source: "closes" } });
  for (const required of [["gate"], null]) {
    assert.deepEqual(failingOrders(routed(["hold:product-manager"]), required), [],
      `hold:product-manager, row held by worker-2879 (required=${JSON.stringify(required)})`);
    assert.deepEqual(failingOrders(routed(["hold:worker-2879"]), required), [], "the row holder's own hold");
    assert.deepEqual(failingOrders(routed(["hold:ceo"]), required), [], "somebody else's hold (#2993)");
    const real: [string, string][] = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]];
    assert.equal(failingOrders(routed(["hold:product-manager"], real), required)[0]?.session, "worker-2879", "third job red");
    assert.equal(failingOrders(routed([]), required)[0]?.session, "worker-2879", "hold removed");
  }
  const labelled = { ...heldPr(["session:worker-5", "hold:product-manager"]), rowOwner: { session: "worker-2879", row: 2879, source: "closes" } };
  assert.deepEqual(failingOrders(labelled, ["gate"]), [], "a labelled PR under product-manager's hold: no order either (#2993)");
});

test("HOLD_RED_JOBS names the jobs ci.yml defines, so the exemption cannot go stale on a rename", { skip: SKIP_FIXTURE }, () => {
  const ci = readFileSync(join(HOME_CHECKOUT, ".github/workflows/ci.yml"), "utf8");
  assert.deepEqual([...HOLD_RED_JOBS], ["deliberateRefusals", "gate"]);
  for (const job of HOLD_RED_JOBS) assert.match(ci, new RegExp(`\\n {2}${job}:\\n`), `${job} is a job in ci.yml`);
});


/**
 * The code host the escalation writes to: a world holding row #2376 as `ready`, activated for the test, and a reader of that row's labels. The escalation labels a row through the code host (its own state), so
 * the `run` the wake hands it is one that fails the test if anything reaches for GitHub; what a label write sends to `gh` is asserted in `plugins/github/rows/gate-reads.test.ts`.
 */
function escalationHost(): () => string[] {
  const host = createFakeCodeHost();
  host.rowsWorld.rows.set(2376, fakeRow(host.rowsWorld, 2376, { labels: ["ready"] }));
  substituteCodeHost(host);
  return () => [...host.rowsWorld.rows.get(2376)!.labels];
}
const noGhRun = (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); };

test("a held PR at the cap stops appearing in stuck, and a real failure under the same hold still escalates -- #2400", { skip: SKIP_FIXTURE }, () => {
  const at = (checkNames: [string, string][], labels = ["hold:product-manager"]) => {
    const orders = failingOrders(heldPr(labels, checkNames), ["gate"]);
    const counts = new Map(orders.map((o) => [o.causeKey, MAX_DELIVERIES]));
    const labelsOfRow = escalationHost();
    const { sent, stuck } = deliver(orders, [], [], { counts, run: () => { throw new Error("nothing may be sent"); } });
    const labelled = escalateStuck(stuck, noGhRun, () => {});
    return { orders, sent, stuck, labelled, labels: labelsOfRow() };
  };
  const held = at(HELD_RED);
  assert.deepEqual([held.orders, held.stuck, held.labelled, held.labels], [[], [], [], ["ready"]],
    "no order, so no stuck line, so no escalation label");
  const real = at([["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["changeset", "FAILURE"]]);
  assert.equal(real.orders.length, 1, "POSITIVE CONTROL: the order exists");
  assert.equal(real.stuck.length, 1, "and at the cap it is stuck, by the ordinary count");
  assert.deepEqual(real.labelled, [2376]);
  assert.deepEqual(real.labels, ["ready", "answer:ceo"], "and the code host's row #2376 now carries the escalation label");
});

test("a PR held by SOMEBODY ELSE at the cap is not stuck and gets no needs:chairman -- #2993", { skip: SKIP_FIXTURE }, () => {
  const foreign = ["session:worker-5", "hold:ceo"];
  const at = (checkNames: [string, string][]) => {
    const orders = failingOrders(heldPr(foreign, checkNames), ["gate"]);
    const counts = new Map(orders.map((o) => [o.causeKey, MAX_DELIVERIES]));
    const labelsOfRow = escalationHost();
    const { stuck } = deliver(orders, [], [], { counts, run: () => { throw new Error("nothing may be sent"); } });
    const labelled = escalateStuck(stuck, noGhRun, () => {});
    return { orders, stuck, labelled, labels: labelsOfRow() };
  };
  const held = at(HELD_RED);
  assert.deepEqual([held.orders, held.stuck, held.labelled, held.labels], [[], [], [], ["ready"]], "(4) a foreign hold: nothing to escalate");
  const real = at([["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]]);
  assert.equal(real.orders[0]?.session, "worker-5", "POSITIVE CONTROL: the owner is still ordered on a real failure");
  assert.equal(real.stuck.length, 1, "and at the cap it is stuck, by the ordinary count");
});


test("a SUPERSEDED red run does not wake anyone -- the newest run per name is what counts", { skip: SKIP_FIXTURE }, () => {
  const twice = { number: 1, isDraft: false, isCrossRepository: false, headRefOid: "abc12345aaaaaaaa", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }],
    comments: [{ body: "Review of #1 at `abc12345`, by `reviewer`: convinced." }],
    statusCheckRollup: [
      { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "FAILURE",
        completedAt: "2026-09-19T10:00:00Z" },
      { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS",
        completedAt: "2026-09-19T11:00:00Z" },
    ] };
  assert.deepEqual(decide({ prs: [twice], readyRows: [], required: ["gate"] }), [],
    "the 11:00 SUCCESS supersedes the 10:00 FAILURE -- reading the union reports a green PR as red");

  const newestIsRed = { ...twice, statusCheckRollup: [
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS",
      completedAt: "2026-09-19T10:00:00Z" },
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "FAILURE",
      completedAt: "2026-09-19T11:00:00Z" },
  ] };
  const [order] = decide({ prs: [newestIsRed], readyRows: [], required: ["gate"] }) as
    { cause: string }[];
  assert.equal(order?.cause, "pr-checks-failing", "a genuinely red newest run must still be reported");
});




test("#1941: the retired timer's units are gone from the shipped host set", { skip: SKIP_FIXTURE }, () => {
  const units = shippedUnits();
  assert.ok(!units.some((u: string) => u.startsWith("a11ign-fleet-gated-nightly")),
    `a11ign-fleet-gated-nightly.* must not ship any more -- found ${units.join(", ")}`);
  assert.ok(units.includes("a11ign-work-tick.timer"), "POSITIVE CONTROL: the tick's own units still ship");
});




/**
 * The logins the drafts below are written by, given to every `decide` here so no test reads the host to learn who the org declares.
 * An explicit `identities:` still wins.
 */
const TEST_IDENTITIES = { exact: ["a11ign-ai-workers", "worker-judge", "worker-1", "worker-tooling"], pattern: [] };
const decide = (args: Parameters<typeof decideOnHost>[0]) => decideOnHost({ identities: TEST_IDENTITIES, ...args });






