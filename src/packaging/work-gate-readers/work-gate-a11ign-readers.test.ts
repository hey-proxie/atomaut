// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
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
 * `src/test-host/test-host.ts`), so they run only when `ATOMAUT_TEST_PROJECT_TREE` names a11ign's checkout (HEY-76). The imports after the tests run nothing on import, so the `no-token` promise holds, and the `beforeEach` clears the process-wide refusal a rate-limit fake would leave behind.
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
import { shippedUnits } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { decide, SKIP_FIXTURE, NOT_A11IGN } from "./work-gate-readers-fixture.ts";
import { CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { comparablePrFiles } from "../../work-gate/vocabulary.ts";
import { partitionUnclaimed } from "../../work-gate/causes/rows-claims.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { PROJECT_TREE_ENV } from "../../test-host/test-host-project-tree.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { DecidedOrder, OpenPullRequestFiles, ShelvedRow } from "./work-gate-a11ign-readers.types.ts";
beforeEach(() => forgetRefusedReads());
afterEach(() => forgetActivation());


const projectTreeNamed = process.env[PROJECT_TREE_ENV];
test(`the a11ign readers RAN: the checkout ${PROJECT_TREE_ENV} names carries packages/`, { skip: projectTreeNamed ? false : `${PROJECT_TREE_ENV} is unset: ${NOT_A11IGN}` }, () => {
  assert.ok(trackedTopLevelDirectories().includes("packages"), `${PROJECT_TREE_ENV} is set but the checkout it names tracks no packages/: the a11ign readers skipped`);
});


const priorityRow = (n: number, ...extra: string[]) =>
  ({ number: n, labels: [{ name: "ready" }, ...extra.map((label) => ({ name: label }))] });
const offered = (rows: unknown[], extra = {}) =>
  decide({ prs: [], readyRows: rows, ...extra })
    .filter((o: DecidedOrder) => o.cause === "ready-row-unclaimed")
    .map((o: DecidedOrder) => o.subject);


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
 */
const regionRow = (n: number, region: string) =>
  ({ number: n, body: `## Region\n\n- \`${region}\`\n\n## Acceptance\n\nnone\n\n## Open-check\n\nnone\n`,
    labels: [{ name: "ready" }] });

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
  assert.deepEqual(orders.filter((o: DecidedOrder) => o.cause === "ready-row-unclaimed"), [],
    "offering it costs a whole session turn to reach the answer this comparison already has");
});

test("the SAME row IS offered when no open PR touches its Region", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")],
    prFiles: [prTouching(1695, "packages/lab/src/packaging/something.test.ts")] });
  assert.deepEqual(orders.map((o: DecidedOrder) => o.subject), ["row-1452"]);
});


test("NO REGION is cannot-ask, not no-overlap -- the row is still offered, as row-claim would grant it", () => {
  const row = { number: 77, labels: [{ name: "ready" }], body: "a row with no template fields at all" };
  const orders = decide({ prs: [], readyRows: [row],
    prFiles: [prTouching(1695, ".github/workflows/release.yml")] });
  assert.deepEqual(orders.map((o: DecidedOrder) => o.subject), ["row-77"],
    "row-claim skips B4 on a Region-less row rather than refusing it; disagreeing here would shelve "
    + "rows the claim would grant, and nothing would ever say so");
});

test("a TRUNCATED pull-request file list is dropped from the comparison, never read as an overlap", () => {
  const raw = [{ number: 1695, changedFiles: 113, files: [{ path: ".github/workflows/release.yml" }] }];
  assert.deepEqual(comparablePrFiles(raw), [], "113 changed files, 1 listed -- not comparable");
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")],
    prFiles: comparablePrFiles(raw) });
  assert.deepEqual(orders.map((o: DecidedOrder) => o.subject), ["row-1452"],
    "the gate fails open and row-claim still refuses at claim time -- shelving can only ever REMOVE a "
    + "wake that would have ended in a refusal");
});


const prClosingRow = (n: number, closes: number[], ...files: string[]) =>
  ({ number: n, files, changedFiles: files.length, closes });

test("#2101 a row is OFFERED although an open PR holds its whole Region, when that PR declares `Closes #<row>`", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(2076, SHARED_FILE)],
    prFiles: [prClosingRow(2077, [2076], SHARED_FILE)] });
  assert.deepEqual(orders.map((o: DecidedOrder) => o.subject), ["row-2076"],
    "a row and its own pull request are one piece of work, and one piece of work cannot collide with itself");
});

test("#2101 NEGATIVE: the same row is still SHELVED behind a PR declaring another row, and behind one " +
  "declaring nothing -- B4 stays unconditional about two SESSIONS in one file", () => {
  const row = regionRow(2076, SHARED_FILE);
  const other = decide({ prs: [], readyRows: [row],
    prFiles: [prClosingRow(2077, [2084], SHARED_FILE)] });
  assert.deepEqual(other.filter((o: DecidedOrder) => o.cause === "ready-row-unclaimed"), []);
  const undeclared = decide({ prs: [], readyRows: [row],
    prFiles: [prTouching(2077, SHARED_FILE)] });
  assert.deepEqual(undeclared.filter((o: DecidedOrder) => o.cause === "ready-row-unclaimed"), []);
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
const shelved = (row: unknown, prFiles: OpenPullRequestFiles[], openRows: unknown[]) =>
  partitionUnclaimed([row], prFiles, { openRows }).blocked.map((b: ShelvedRow) => b.number);

test("#2493 THE POSITIVE: a held PR whose every closed row is blockedBy the asking row does not shelve it", () => {
  const row = regionRow(2399, HELD_REGION);
  const openRows = [edgeRow(2359, 2399)];
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], openRows), []);
  const orders = decide({ prs: [], readyRows: [row], prFiles: [heldPrClosing([2359])], openRows });
  assert.deepEqual(orders.filter((o: DecidedOrder) => o.cause === "ready-row-unclaimed")
    .map((o: DecidedOrder) => o.subject), ["row-2399"], "offered, as `row-claim` would grant it");
});

test("#2493 NEGATIVES, through the gate: no edge, an edge to another row, no hold, and an unread row all SHELVE", () => {
  const row = regionRow(2399, HELD_REGION);
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], [edgeRow(2359)]), [2399], "held, no edge");
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], [edgeRow(2359, 2084)]), [2399], "an edge to ANOTHER row");
  assert.deepEqual(shelved(row, [unheldPrClosing([2359])], [edgeRow(2359, 2399)]), [2399], "an edge but no `hold:`");
  assert.deepEqual(shelved(row, [heldPrClosing([2359])], []), [2399], "the closed row is not among those read: not excluded");
  assert.deepEqual(partitionUnclaimed([row], [heldPrClosing([2359])]).blocked.map((b: ShelvedRow) => b.number),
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
  assert.ok(start !== -1, "the bullet is gone");
  const bullet = brief.slice(start, brief.indexOf("\n- **", start + 1));
  assert.match(bullet, /`SOLE HOLDER IS A HELD PR`/);
  assert.match(bullet, /only holder carries `hold:`/, "the condition that makes the line true");
  assert.match(bullet, /FIRST audit/, "the point of the row: the cycle is named at the first reading, not the fifth");
  assert.match(bullet, /--add-blocked-by/, "and the remedy is the edge, which is data, not a comment");
});


test("prFiles omitted means no overlap is KNOWABLE, so every row is offered exactly as before", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1452, ".github/workflows/release.yml")] });
  assert.deepEqual(orders.map((o: DecidedOrder) => o.subject), ["row-1452"],
    "a caller that cannot read files must never be worse off than one that never asked");
});

test("the empty-shelf order says WHY the pool is empty, and BLOCKED is not the same as LANED", () => {
  const orders = decide({ prs: [], readyRows: [regionRow(1320, ".github/workflows/release.yml")],
    promotableRows: [{ number: 800, labels: [{ name: "backlog" }] }],
    prFiles: [prTouching(1695, ".github/workflows/release.yml")] });
  const shelf = orders.find((o: DecidedOrder) => o.cause === "ready-queue-empty")!;
  assert.match(shelf.prompt, /1 unlaned row\(s\) blocked \(#1320: overlaps #1695/);
  assert.doesNotMatch(shelf.prompt, /belong to a lane/,
    "no row here is laned -- saying so sends product-manager to an owner who has nothing to answer");
  assert.match(shelf.prompt, /NOT rows to promote past/,
    "a blocked row is waiting on a pull request; promoting over the same files just moves the refusal");
});




test("every cause is classified as START or FINISH -- a new one cannot default into a window", { skip: SKIP_FIXTURE }, () => {
  const finish = CAUSES.filter((c: string) => !START_CAUSES.includes(c)).toSorted(compareCodeUnits);
  assert.deepEqual(START_CAUSES.toSorted(compareCodeUnits),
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








test("#1941: the retired timer's units are gone from the shipped host set", { skip: SKIP_FIXTURE }, () => {
  const units = shippedUnits();
  assert.ok(units.every((u: string) => !u.startsWith("a11ign-fleet-gated-nightly")),
    `a11ign-fleet-gated-nightly.* must not ship any more -- found ${units.join(", ")}`);
  assert.ok(units.includes("a11ign-work-tick.timer"), "POSITIVE CONTROL: the tick's own units still ship");
});










