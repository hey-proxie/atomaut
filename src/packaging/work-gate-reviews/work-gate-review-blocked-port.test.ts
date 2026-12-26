// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the ticket port is a fake and the pull requests are in memory; nothing here spawns `gh`
import { test } from "node:test";
import { REVIEW_BLOCKED_SWITCH_ENV, staleRefusalOf, withStaleRefusals } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import type { StaleRefusalPort } from "../../work-gate/tick/tick-decisions-and-flags/stale-refusal-record.types.ts";
import { reviewBlocked } from "../../work-gate/causes/pr-reviews.ts";
import { perPullRequestOrders } from "../../work-gate/pr-orders.ts";
import { reviewBlockedOrders } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CausedOrder, FakePortOptions, Pr, RecordedDecision, RefusedOptions, SessionOrder, WrittenDecision } from "./work-gate-review-blocked-port.types.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import assert from "node:assert/strict";

const HOME = "a11ign/agent-org";
const NOW = Date.parse("2026-10-10T17:00:00Z");
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-10T16:00:00Z" }];
const OLD = "0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0";
const HEAD = "4ead4ead4ead4ead4ead4ead4ead4ead4ead4ead";
const NEWER = "2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e";

/**
 * A green, ready, unheld pull request GitHub holds with `CHANGES_REQUESTED`, refused at `refusedAt`; `session` labels it to an owner.
 * @param number the pull request's number
 * @param refusedAt the commit the refusal was posted at, or null for none
 * @param given the session that labels it and the fields that override the defaults
 * @param given.session the session that owns it, or null for none
 * @param given.over the fields that override the defaults
 */
const refused = (number: number, refusedAt: string | null, { session = null, over = {} }: RefusedOptions = {}): Pr => ({
  number, headRefOid: HEAD, isDraft: false, statusCheckRollup: GREEN, updatedAt: "2026-10-10T16:59:00Z", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
  headRefName: `agent/some-slug-${number}`, comments: [], closingIssuesReferences: [], author: { login: "worker-1" }, reviewDecision: "CHANGES_REQUESTED",
  labels: session === null ? [] : [{ name: `session:${session}` }],
  reviews: refusedAt === null ? [] : [{ state: "CHANGES_REQUESTED", commit: { oid: refusedAt }, submittedAt: "2026-10-10T15:00:00Z" }],
  ...over,
});

/**
 * One tick of the cause: the pull requests stamped through the fake port, then the orders `decide` would make from them.
 * @param prs the pull requests the tick reads
 * @param given the fake port and the environment the tick reads
 * @param given.port the fake port the stamps are written through
 * @param given.environment the environment the switch is read from
 */
function tick(prs: Pr[], { port = fakePort(), environment = {} }: { port?: ReturnType<typeof fakePort>; environment?: Record<string, string | undefined> } = {}) {
  const said: string[] = [];
  const stamped = withStaleRefusals(prs, null, { portFor: port.portFor, env: environment, log: (line) => { said.push(line); }, now: NOW, scope: HOME });
  return { stamped, orders: reviewBlockedOrders(reviewBlocked(stamped, null)), said, ...port };
}

/** `refuse` makes every record throw; the fake keeps what was posted and which repositories were asked. */
function fakePort({ refuse = false }: FakePortOptions = {}) {
  const comments: WrittenDecision[] = [];
  const scopesAsked: string[] = [];
  const portFor = (scope: string): StaleRefusalPort => {
    scopesAsked.push(scope);
    return {
      postDecision(ref, decision) {
        if (refuse) throw new Error("HTTP 502: the comment could not be posted");
        comments.push({ ref, decision });
        return "1";
      },
    };
  };
  return { portFor, comments, scopesAsked };
}


function assertRecordedOnPullRequest(decision: RecordedDecision): void {
  assert.equal(decision.role, "work-gate");
  assert.equal(decision.kind, "pr-review-blocked");
  assert.match(decision.text, new RegExp(`posted at \`${OLD.slice(0, 8)}\`, and the head is now \`${HEAD.slice(0, 8)}\``));
  assert.match(decision.text, new RegExp(`<!-- stale-refusal: ${OLD} -->`), "the marker the next tick finds");
}

test("a CHANGES_REQUESTED at an older commit.oid than headRefOid produces no order, and the gate records it on the pull request", () => {
  const prs = [refused(7001, OLD, { session: "worker-7001" }), refused(7002, OLD)];
  const { orders, comments, said, scopesAsked } = tick(prs);
  assert.deepEqual(orders, [], "neither the labelled one nor the unlabelled one is anybody's order");
  assert.deepEqual(comments.map((c) => c.ref), [{ tracker: "github", scope: HOME, id: 7001 }, { tracker: "github", scope: HOME, id: 7002 }], "one row write each, on the pull request");
  assert.deepEqual(scopesAsked, [HOME, HOME], "asked of the repository the pull requests are in");
  for (const { decision } of comments) assertRecordedOnPullRequest(decision);
  assert.match(said.join(""), /#7001 was refused at 0ld0ld0l, the head is 4ead4ead -- recorded on it, no order/);
  assert.equal(tick([refused(7001, HEAD, { session: "worker-7001" }), refused(7002, HEAD)]).orders.length, 2);
});

test("a CHANGES_REQUESTED at the current head produces the order, to the owner session when there is one", () => {
  const { orders, comments, scopesAsked } = tick([refused(7003, HEAD, { session: "worker-7003" })]);
  assert.deepEqual([comments.length, scopesAsked.length], [0, 0], "a live refusal is not recorded and no port is asked");
  assert.deepEqual(orders.map((o) => [o.session, o.cause, o.causeKey]), [["worker-7003", "pr-review-blocked", "worker-7003/pr-review-blocked/pr-7003/REFUSED"]],
    "to the session on its label, directly, and not to a manager");
  assert.match(orders[0].prompt, /The refusal was posted AT the current head `4ead4ead`: it is live and the rework is yours\./);
});

test("an unowned pull request still produces the manager's order", () => {
  const { orders } = tick([refused(7004, HEAD), refused(7005, HEAD)]);
  assert.equal(orders.length, 1, "one set order, as it was");
  assert.equal(orders[0].session, "product-manager");
  assert.equal(orders[0].cause, "pr-review-blocked");
  assert.equal(orders[0].causeKey, "product-manager/pr-review-blocked/7004:REFUSED.7005:REFUSED");
  const mixed = tick([refused(7006, HEAD, { session: "worker-7006" }), refused(7007, HEAD)]).orders;
  assert.deepEqual(mixed.map((o) => o.session).toSorted(compareCodeUnits), ["product-manager", "worker-7006"]);
});

test("negative control: with the switch off, the older-head refusal produces today's order", () => {
  const prs = [refused(7008, OLD, { session: "worker-7008" }), refused(7009, OLD)];
  const off = tick(prs, { environment: { [REVIEW_BLOCKED_SWITCH_ENV]: "off" } });
  assert.deepEqual([off.comments.length, off.scopesAsked.length, off.said.length], [0, 0, 0], "no write, no port asked, nothing said");
  assert.equal(off.stamped, prs, "the list comes back as it was");
  assert.deepEqual(off.orders, reviewBlockedOrders(reviewBlocked(prs, null)), "and the orders are the ones the bare readers have always made");
  assert.deepEqual(off.orders.map((o) => o.session).toSorted(compareCodeUnits), ["product-manager", "worker-7008"]);
  assert.match(off.orders.find((o) => o.session === "worker-7008")?.prompt ?? "", /The refusal was posted at `0ld0ld0l` and the head is now `4ead4ead`: you pushed after it, and the refusal STILL STANDS/);
});


test("a record is said once: the next tick finds it in the pull request's own comments and posts nothing, and the pull request is still not ordered", () => {
  const first = tick([refused(7010, OLD)]);
  assert.equal(first.comments.length, 1);
  const recorded = refused(7010, OLD, { over: { comments: [{ body: first.comments[0].decision.text + "\n\n<!-- stale-refusal: " + OLD + " -->" }] } });
  const second = tick([recorded]);
  assert.deepEqual([second.comments.length, second.said.length], [0, 0], "no second comment and no repeated log line");
  assert.deepEqual(second.orders, []);
});

test("a record that cannot be posted keeps the pull request in the order, and the order is today's", () => {
  const { orders, said } = tick([refused(7011, OLD, { session: "worker-7011" })], { port: fakePort({ refuse: true }) });
  assert.deepEqual(orders.map((o) => o.causeKey), ["worker-7011/pr-review-blocked/pr-7011/REFUSED"]);
  assert.match(said.join(""), /COULD NOT RECORD the stale refusal on #7011 \(HTTP 502/);
});

test("every doubt is a wake: a refusal at the head beside an older one, an unnamed commit, an equal patch, a draft and a held pull request are not stale", () => {
  const both = refused(7012, OLD, { over: { reviews: [
    { state: "CHANGES_REQUESTED", commit: { oid: OLD } }, { state: "CHANGES_REQUESTED", commit: { oid: HEAD } }] } });
  const unnamed = refused(7013, OLD, { over: { reviews: [{ state: "CHANGES_REQUESTED", commit: { oid: "" } }] } });
  const samePatch = refused(7014, OLD, { over: { patchIds: { [OLD]: "aaaaaaaaaaaa", [HEAD]: "aaaaaaaaaaaa" } } });
  const changedPatch = refused(7015, OLD, { over: { patchIds: { [OLD]: "aaaaaaaaaaaa", [HEAD]: "bbbbbbbbbbbb" } } });
  assert.equal(staleRefusalOf(both), null, "a refusal at the current head is live whatever was refused earlier");
  assert.equal(staleRefusalOf(unnamed), null, "no commit named is no comparison");
  assert.equal(staleRefusalOf(samePatch), null, "the same patch is the same work, refused: the rework is still owed (#3045)");
  assert.equal(staleRefusalOf(changedPatch), OLD, "a patch known to differ is stale");
  assert.equal(staleRefusalOf(refused(7016, OLD, { over: { reviewDecision: "APPROVED" } })), null, "a refusal GitHub no longer counts is not this cause's subject at all");
  const result = tick([both, unnamed, samePatch]);
  assert.deepEqual(result.comments, [], "nothing recorded for any of them");
  assert.equal(result.orders.length, 1, "and all three are in the one set order");
  assert.equal(result.orders[0].causeKey, "product-manager/pr-review-blocked/7012:REFUSED.7013:REFUSED.7014:REFUSED");
  const draft = tick([refused(7017, OLD, { over: { isDraft: true } }), refused(7018, OLD, { over: { labels: [{ name: "hold:ceo" }] } })]);
  assert.deepEqual([draft.comments.length, draft.orders.length], [0, 0], "outside the cause's population nothing is read, written or ordered");
});

test("the stamp names the refusal it was made for: a newer refusal on the same pull request is ordered", () => {
  const [stamped] = tick([refused(7019, OLD)]).stamped;
  assert.equal((stamped as Pr).staleRefusal, OLD);
  const refusedAgain = { ...stamped, headRefOid: NEWER, reviews: [...((stamped as Pr).reviews as object[]), { state: "CHANGES_REQUESTED", commit: { oid: NEWER } }] };
  assert.deepEqual(reviewBlockedOrders(reviewBlocked([refusedAgain], null)).map((o) => o.causeKey), ["product-manager/pr-review-blocked/7019:REFUSED"]);
});

test("the reviewer is still asked: the older-head refusal's pull request earns `draft-awaiting-verdict` at its patch, so leaving it out of this cause leaves no gap", () => {
  const pr = refused(7020, OLD, { session: "worker-7020", over: { patchIds: { [OLD]: "aaaaaaaaaaaa", [HEAD]: "bbbbbbbbbbbb" } } });
  const { orders } = tick([pr]);
  assert.deepEqual(orders, []);
  const asked = perPullRequestOrders([pr] as never, null, { baseTip: null, now: NOW }).filter((o: CausedOrder) => o.cause === "draft-awaiting-verdict");
  assert.deepEqual(asked.map((o: SessionOrder) => o.session), ["reviewer-7020"], "one reviewer order, to the pull request's own seat, at the head the refusal did not see");
});

function assertWriterStaysBehindPort(source: string, head: string): void {
  const start = source.indexOf(head);
  const end = source.indexOf("\n}\n", start);
  assert.ok(start > 0 && end > start, `${head} is found`);
  const body = source.slice(start, end);
  for (const forbidden of [/execFileSync/, /\bspawn/, /"gh"/, /issue comment/, /pr review/]) {
    assert.doesNotMatch(body.replaceAll(/defaultRun \}\)\)?/g, ""), forbidden, `${head} must not reach the code host except through the port (${forbidden})`);
  }
}

test("the writer reaches a tracker only through the port, and the stale reading is pure", () => {
  const source = workGateSource();
  for (const head of ["export function withStaleRefusals(", "export function staleRefusalOf("]) assertWriterStaysBehindPort(source, head);
});
