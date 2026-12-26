// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Open pull requests that close an issue GitHub did not resolve, and the primary checkout's drift from origin. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { readPrs } from "../../work-gate/reads/read-memo-and-exit.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { closesUnresolvedOrders, closesUnresolvedPrs } from "../../work-gate/causes/rows-claims.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { primaryStaleOrders, withStalePrimaryNotice } from "../../work-gate/causes/org-health-host-drift.ts";
import { GREEN, draft, decide } from "./gate-builders-fixture.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const CLOSES_NOW = Date.parse("2026-09-30T13:00:00Z");

/**
 * An open PR declaring `Closes #<prNumber + 1000>`; `resolved` is what GitHub answered (`null` = the field was not read).
 * @param prNumber the pull request number
 * @param resolved the issue numbers GitHub resolved the pull request to, or null when not read
 * @param body the pull request body that declares the link
 */
function closesPr(prNumber: number, resolved: number[] | null, body = `Closes #${prNumber + 1000}`) {
  return { ...draft(prNumber, GREEN), body, createdAt: "2026-09-30T10:00:00Z",
    ...(resolved === null ? {} : { closingIssuesReferences: resolved.map((number) => ({ number })) }) };
}

const FOUR_UNRESOLVED = [closesPr(1, []), closesPr(2, []), closesPr(3, []), closesPr(4, [])];

test("#2823: four open PRs declaring a Closes that GitHub resolved nothing for wake `product-manager` ONCE, with the answer", () => {
  const orders = closesUnresolvedOrders(FOUR_UNRESOLVED, CLOSES_NOW);
  assert.equal(orders.length, 1, "one order for the condition, not one per pull request");
  const [order] = orders;
  assert.deepEqual([order.session, order.cause], ["product-manager", "closes-unresolved-repo-wide"]);
  assert.ok(CAUSES.includes(order.cause) && JUDGMENT_CAUSES.includes(order.cause) && !START_CAUSES.includes(order.cause));
  for (const n of [1, 2, 3, 4]) assert.ok(order.prompt.includes(`#${n}`), `the order names #${n}`);
  assert.match(order.prompt, /oldest open 3h/, "and says how long the condition has stood");
  assert.equal(order.causeKey, "product-manager/closes-unresolved-repo-wide/1+2+3+4", "keyed on the SET of pull requests");
  assert.deepEqual(closesUnresolvedOrders([...FOUR_UNRESOLVED].toReversed(), CLOSES_NOW)[0].causeKey, order.causeKey,
    "and the read order does not change the key");
  assert.deepEqual(decide({ prs: FOUR_UNRESOLVED, readyRows: [] }).filter((o) => o.cause === order.cause).length, 1,
    "`decide` emits it -- a builder nobody calls wakes nobody");
});

test("#2823: the order clears when ANY of them resolves, and is silent on every non-repo-wide shape", () => {
  const key = (prs: unknown[]) => closesUnresolvedOrders(prs, CLOSES_NOW).map((o) => o.causeKey);
  assert.deepEqual(key([closesPr(1, []), closesPr(2, []), closesPr(3, []), closesPr(4, [999])]), [],
    "the newest PR resolved -- GitHub is resolving, so it is not repo-wide");
  assert.deepEqual(key([closesPr(1, []), closesPr(2, []), closesPr(3, [998]), closesPr(4, [])]), [],
    "a sibling resolved");
  assert.deepEqual(key(FOUR_UNRESOLVED.slice(0, 3)), [], "one under test plus only two siblings is 'cannot say', not a fault");
  assert.deepEqual(key([closesPr(1, []), closesPr(2, []), closesPr(3, []), closesPr(4, [], "Closes: none -- docs")]), [],
    "a PR declaring `none` is no sibling and no subject");
  assert.deepEqual(key(FOUR_UNRESOLVED.map((pr) => closesPr(pr.number, null))), [],
    "an unread `closingIssuesReferences` is not asked, and never reads as 'resolved nothing'");
  assert.deepEqual(closesUnresolvedOrders(null, CLOSES_NOW), [], "a refused PR read has no PRs to name");
  assert.equal(closesUnresolvedPrs(FOUR_UNRESOLVED).length, 4, "the positive control for every emptiness above");
});

test("#2823: a fifth PR changes the key (a new set is a new condition), and a missing createdAt drops only the age", () => {
  const five = [...FOUR_UNRESOLVED, closesPr(5, [])];
  assert.equal(closesUnresolvedOrders(five, CLOSES_NOW)[0].causeKey, "product-manager/closes-unresolved-repo-wide/1+2+3+4+5");
  const undated = FOUR_UNRESOLVED.map((pr) => ({ ...pr, createdAt: undefined }));
  const [order] = closesUnresolvedOrders(undated, CLOSES_NOW);
  assert.ok(order && !order.prompt.includes("oldest open"));
});

test("#2823: readPrs asks for `closingIssuesReferences` and `createdAt`, the two fields the Closes cause reads", () => {
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  const fields = new Set(String(calls[0][calls[0].indexOf("--json") + 1]).split(","));
  assert.ok(fields.has("closingIssuesReferences") && fields.has("createdAt"));
});

const PRIMARY_DIRTY_BEHIND = { sha: "a5f407d4f0000000", originSha: "9c6ab24630000000", behind: 41, ahead: 0,
  dirty: ["packages/lab/src/capture-screenreader-dataset.mjs", "packages/lab/src/packaging/wake-by-hand.test.ts"] };

const PRIMARY_CURRENT = { sha: "9c6ab24630000000", originSha: "9c6ab24630000000", behind: 0, ahead: 0, dirty: [] };

test("#2781 POSITIVE CONTROL: a dirty, behind primary wakes ceo naming the dirty paths, the shas and the distance", () => {
  const orders = primaryStaleOrders(PRIMARY_DIRTY_BEHIND);
  assert.equal(orders.length, 1);
  const [order] = orders;
  assert.equal(order.session, "ceo", "ceo owns the primary (.github/CLAUDE.md)");
  assert.equal(order.cause, "primary-stale");
  for (const pattern of [/capture-screenreader-dataset\.mjs/, /wake-by-hand\.test\.ts/, /41 commit\(s\) behind/,
    /a5f407d4f/, /9c6ab2463/]) assert.match(order.prompt, pattern);
  assert.match(order.prompt, /salvage/, "the edits are someone's work: save before clearing");
});

test("#2781 done-when 4: a DIRTY primary already AT origin/main is reported the tick the edit appears, before any update fails", () => {
  const [order] = primaryStaleOrders({ ...PRIMARY_CURRENT, dirty: ["package.json"] });
  assert.ok(order, "dirty alone is enough");
  assert.match(order.prompt, /package\.json/);
  assert.match(order.prompt, /0 commit\(s\) behind/);
});

test("#2781: a BEHIND primary that is clean is still a signal, and says to read the update's own output", () => {
  const [order] = primaryStaleOrders({ ...PRIMARY_CURRENT, sha: "1111111110000000", behind: 3 });
  assert.match(order.prompt, /No tracked path is dirty/);
  assert.match(order.prompt, /3 commit\(s\) behind/);
});

test("#2781: a primary CARRYING commits origin lacks is a signal too", () => {
  const [order] = primaryStaleOrders({ ...PRIMARY_CURRENT, sha: "2222222220000000", ahead: 2 });
  assert.match(order.prompt, /carrying 2 commit\(s\) origin lacks/);
});

test("#2781: a current primary, and an UNASKABLE one, emit nothing -- two different claims, asserted apart", () => {
  assert.deepEqual(primaryStaleOrders(PRIMARY_CURRENT), [], "looked at, and current");
  assert.deepEqual(primaryStaleOrders(), [], "not asked (a linked worktree, CI): never a false alarm");
  assert.deepEqual(primaryStaleOrders(undefined), [], "passed as `undefined` is the same claim as omitted");
});

test("#2781: the causeKey is stable while nothing changes and new when a merge lands or the dirty set changes", () => {
  const key = primaryStaleOrders(PRIMARY_DIRTY_BEHIND)[0].causeKey;
  assert.equal(primaryStaleOrders({ ...PRIMARY_DIRTY_BEHIND, dirty: [...PRIMARY_DIRTY_BEHIND.dirty].toReversed() })[0].causeKey, key,
    "the reader's order is not a new question");
  assert.notEqual(primaryStaleOrders({ ...PRIMARY_DIRTY_BEHIND, originSha: "3333333330000000" })[0].causeKey, key, "another merge");
  assert.notEqual(primaryStaleOrders({ ...PRIMARY_DIRTY_BEHIND, dirty: ["one-more.mjs", ...PRIMARY_DIRTY_BEHIND.dirty] })[0].causeKey, key,
    "another edited file");
});

test("#2781: it is an ACTION cause (re-offered on the expiry), FINISH not START, and decide() routes it only when handed a drift", () => {
  assert.ok(CAUSES.includes("primary-stale"), "or worker-profile refuses it at run time");
  assert.ok(!JUDGMENT_CAUSES.includes("primary-stale"), "a judgment cause is never re-offered; a stale primary must be");
  assert.ok(!START_CAUSES.includes("primary-stale"), "a drain must not withhold it");
  assert.ok(decide({ prs: [], readyRows: [], primaryDrift: PRIMARY_DIRTY_BEHIND }).some((o) => o.cause === "primary-stale"));
  assert.deepEqual(decide({ prs: [], readyRows: [] }).filter((o) => o.cause === "primary-stale"), [], "not asked -> no order");
  assert.deepEqual(decide({ prs: [], readyRows: [], primaryDrift: PRIMARY_CURRENT }).filter((o) => o.cause === "primary-stale"), []);
});

test("#2781 done-when 2: every other order is headed with the stale sha and the count; the current primary's orders are untouched", () => {
  const orders = [{ cause: "host-units-stale", prompt: "run host:install" }, { cause: "primary-stale", prompt: "own text" }];
  const [other, own] = withStalePrimaryNotice(orders, PRIMARY_DIRTY_BEHIND);
  assert.match(other.prompt, /^\[THIS GATE IS RUNNING FROM A STALE PRIMARY: a5f407d4f, 41 commit\(s\) behind origin\/main 9c6ab2463/);
  assert.match(other.prompt, /run host:install$/, "the original text follows, unchanged");
  assert.equal(own.prompt, "own text", "primary-stale already says it");
  assert.deepEqual(withStalePrimaryNotice(orders, PRIMARY_CURRENT), orders, "current: not one byte changed");
  assert.deepEqual(withStalePrimaryNotice(orders), orders, "not asked: not one byte changed");
  assert.deepEqual(withStalePrimaryNotice(orders, { ...PRIMARY_CURRENT, dirty: ["x"] }), orders,
    "dirty but AT origin/main: the orders ARE current, so they are not bannered");
});

test("#2781 the tick READS the primary and WIRES it: main() reads it once, feeds decide, and banners the decided orders", () => {
  const source = workGateSource();
  assert.match(source, /primaryDrift = readPrimaryDriftNow\(\)/);
  assert.match(source, /const decideArguments = \{ primaryDrift,/);
  assert.match(source, /withStalePrimaryNotice\(decideAndTap\(decideArguments\), primaryDrift \?\? undefined\)/, "the SAME reading banners the orders");
  assert.match(source, /const input = decideInputOf\(decideArguments\), orders = decide\(input\);/, "and `decideAndTap` still calls `decide` with the arguments it was given, each `null` reading left out");
});
