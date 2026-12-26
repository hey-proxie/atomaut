// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Constraints added to a claimed row after the claim: the order that wakes its holder, and which comments and body markers count. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { MAX_ROW_ORDERS_PER_TICK } from "../../work-gate/vocabulary.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readClaimedRowComments } from "../../work-gate/reads.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { claimedRowAmendedOrders, constraintsAfterClaim, amendmentsOn, CONSTRAINT_COMMENT_MARKER, CONSTRAINT_BODY_PREFIX } from "../../work-gate/causes/rows-amended.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import type { ClaimedRowComment } from "./claimed-row-amended.types.ts";
import { readLedger, WAKE_TTL_MS } from "../../wake/session-endings.ts";
import { JUDGMENT_TTL_MS } from "../../wake/seat-reset.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import { blockedByClosed, heldRow, decide } from "./gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const CLAIM_RECORD = { id: "IC_claim", body: "<!-- row-claim: claim record -->\n**Claim record** -- claimed by `worker-capture`." };

const CONSTRAINT = { id: "IC_constraint",
  body: "## CONSTRAINT\n\n`ceo`'s ruling: this row may NOT be implemented by granting a token." };

const BUILD_REPORT = { id: "IC_build", body: "Built as draft #2105. The Acceptance passes at `0da227db0`." };

/**
 * A claimed row, with the comment page `readClaimedRowComments` would have returned for it.
 * A cause that fired on any comment would wake the holder for their own claim record and build report, so the match stays narrow.
 * @param n the row's issue number
 * @param comments the comments the page returns for it
 */
const withComments = (n: number, comments: ClaimedRowComment[]) => [{ number: n, comments }];

test("#2110: a `## CONSTRAINT` comment posted after the claim wakes the SESSION THAT HOLDS THE ROW", () => {
  const [order] = claimedRowAmendedOrders([heldRow(2099, "worker-capture")],
    withComments(2099, [CLAIM_RECORD, BUILD_REPORT, CONSTRAINT]));
  assert.equal(order?.session, "worker-capture",
    "read from the row's own `session:` label -- no address book, which is why this is the gate's "
    + "question and not a messaging one");
  assert.equal(order?.cause, "claimed-row-amended");
  assert.equal(order?.causeKey, "worker-capture/claimed-row-amended/row-2099/IC_constraint",
    "keyed on the MARKER, so a second constraint is a second question and an unchanged row is silent");
  assert.match(order?.prompt ?? "", /## CONSTRAINT/,
    "the prompt names what changed; a woken turn that has to survey the row is a tick with extra steps");
});

test("#2110: an ORDINARY comment on a claimed row emits nothing -- a claim record, a build report", () => {
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2099, "worker-capture")],
    withComments(2099, [CLAIM_RECORD, BUILD_REPORT])), [],
    "the marker is DECLARED and parsed, never inferred from prose");
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2099, "worker-capture")], withComments(2099, [])), [],
    "and a claimed row with no comments at all is not an amendment either");
});

test("#2110: a constraint the row ALREADY CARRIED at claim time is not news -- the record is the clock", () => {
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2099, "worker-capture")],
    withComments(2099, [CONSTRAINT, CLAIM_RECORD])), [],
    "it was there to be read when the row was taken; this cause is about a row moving UNDER a holder");
  assert.deepEqual(constraintsAfterClaim([CONSTRAINT, CLAIM_RECORD, BUILD_REPORT]), []);
  assert.deepEqual(constraintsAfterClaim([CONSTRAINT, CLAIM_RECORD, CONSTRAINT]).map((c) => c.id),
    ["IC_constraint"], "the SECOND claim is the anchor, and the constraint after it still counts");
});

test("#2110: a comment that QUOTES the marker is not a constraint -- mention versus use", () => {
  const quoting = { id: "IC_meta",
    body: "I am adding a cause that fires on a `## CONSTRAINT` heading -- see #2110 for the shape." };
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2110, "worker-capture")],
    withComments(2110, [CLAIM_RECORD, quoting])), [],
    "anchored to a line start, or this repo's own announcement of the feature triggers it");
  assert.ok(CONSTRAINT_COMMENT_MARKER === "## CONSTRAINT",
    "the literal #2099 actually used at 10:22:34Z, before this cause existed to read it");
});

test("#2110: a `Constraint:` line in the ROW BODY is the other declared spelling", () => {
  const [order] = claimedRowAmendedOrders(
    [heldRow(1234, "orchestrator", { body: "## What is wrong\n\nConstraint: no new unconditional read.\n" })],
    withComments(1234, [CLAIM_RECORD]));
  assert.equal(order?.cause, "claimed-row-amended");
  assert.match(order?.prompt ?? "", /Constraint: no new unconditional read\./,
    "the whole line is quoted back, so the woken turn does not have to go and find it");
  assert.ok(CONSTRAINT_BODY_PREFIX === "Constraint:",
    "the `Acceptance:`/`Closes:`/`Not-before:` family's shape -- a declared, parsed body field");
});

/** The dedupe key the amendment order gets for a holder whose row body carries `line`. */
const keyFor = (line: string) => claimedRowAmendedOrders(
  [heldRow(1234, "orchestrator", { body: `${line}\n` })], withComments(1234, [CLAIM_RECORD]))[0]?.causeKey;

test("#2110: a REPLACED body constraint is a new question, because the key is the LINE and not its presence", () => {
  const first = keyFor("Constraint: no new unconditional read.");
  const second = keyFor("Constraint: no new unconditional read, and no per-row call.");
  assert.ok(first && second, "both must produce an order at all, or this compares two silences");
  assert.notEqual(first, second,
    "keying on mere PRESENCE would make a row whose constraint was rewritten look unchanged -- and the "
    + "rewrite is exactly the amendment a holder must be told about");
});

test("#2110: #1918 gained an open `blockedBy` on #2100 while `orchestrator` held it", () => {
  const [order] = claimedRowAmendedOrders(
    [heldRow(1918, "orchestrator", { blockedBy: { nodes: [{ number: 2100, state: "OPEN" }] } })],
    withComments(1918, [CLAIM_RECORD]));
  assert.equal(order?.session, "orchestrator");
  assert.equal(order?.causeKey, "orchestrator/claimed-row-amended/row-1918/blocked.2100");
  assert.match(order?.prompt ?? "", /#2100/, "the prompt names the blocker, not just the fact of one");
});

test("#2110: a CLOSED blocker is not an amendment -- `blocker-cleared` owns that direction", () => {
  assert.deepEqual(claimedRowAmendedOrders([heldRow(1908, "worker-capture", { ...blockedByClosed })],
    withComments(1908, [CLAIM_RECORD])), [],
    "this cause says a row got HARDER; the row getting easier is #2027's, and emitting both would wake "
    + "a holder twice for one event");
  assert.deepEqual(amendmentsOn({ number: 1908, ...blockedByClosed }, [CLAIM_RECORD]), []);
});

test("#2110: an UNCLAIMED row is outside this cause entirely -- there is nobody it is news to", () => {
  const constrained = withComments(2099, [CLAIM_RECORD, CONSTRAINT]);
  assert.deepEqual(claimedRowAmendedOrders([{ number: 2099, labels: [{ name: "ready" }] }], constrained), [],
    "a constraint on a free row is read by whoever claims it -- that is what claiming a row is");
  assert.deepEqual(claimedRowAmendedOrders([{ number: 2099, labels: [{ name: "in-progress" }] }], constrained), [],
    "a claim with no `session:` label names nobody, and waking a session called \"\" is an order with "
    + "nowhere to go");
  assert.deepEqual(claimedRowAmendedOrders(
    [{ number: 2099, labels: [{ name: "was-ready" }, { name: "session:worker-capture" }] }], constrained), [],
    "the claim label is what says a session is HOLDING the row");
});

test("#2110: an unchanged row mints the SAME key every tick, and a second constraint mints a new one", () => {
  const row = heldRow(2099, "worker-capture");
  const once = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT]));
  const twice = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT]));
  assert.deepEqual(once, twice,
    "byte-identical, so the waker's ledger deduplicates it -- that is what lets this gate be stateless");
  const second = { id: "IC_constraint2", body: "## CONSTRAINT\n\nAnd it must not add an unconditional read." };
  const after = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT, second]));
  assert.notEqual(after[0]?.causeKey, once[0]?.causeKey,
    "a SECOND constraint is a second order -- the newest marker names the key, so the dedupe stops matching");
});

test("#2182: it is a JUDGMENT cause -- its answer is durable, so an unchanged row is not re-asked", () => {
  assert.ok(CAUSES.includes("claimed-row-amended"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(JUDGMENT_CAUSES.includes("claimed-row-amended"),
    "a holder who has decided to wait reaches the same answer on every re-ask");
  assert.ok(!START_CAUSES.includes("claimed-row-amended"),
    "FINISH: its subject is a row the session already holds");
});

test("#2182: the UNCHANGED marker set goes quiet past the action clock, and a CHANGED one does not", () => {
  const row = heldRow(2099, "worker-capture");
  const unchanged = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT]));
  const key = unchanged[0]?.causeKey ?? "";
  assert.equal(key, "worker-capture/claimed-row-amended/row-2099/IC_constraint",
    "the key this test suppresses is the one the gate really mints");

  const at = Date.parse("2026-09-23T15:29:26Z");
  const ledger = `${at}\t${key}\n`;
  const read = () => ledger;
  const live = (now: number) => readLedger("/ledger", { read: read as never, now, judgment: new Set(JUDGMENT_CAUSES) });

  assert.ok(live(at + WAKE_TTL_MS + 60_000).has(key),
    "31 minutes on, an unchanged wait must not buy another model turn to reach the same conclusion");
  assert.ok(live(at + JUDGMENT_TTL_MS - 60_000).has(key), "still silent just inside the judgment window");
  assert.ok(!live(at + JUDGMENT_TTL_MS + 1).has(key), "and it IS re-offered once the window closes");

  const second = { id: "IC_constraint2", body: "## CONSTRAINT\n\nAnd it must not add an unconditional read." };
  const changed = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT, second]));
  const changedKey = changed[0]?.causeKey ?? "";
  assert.notEqual(changedKey, key, "a second constraint is a second question");
  assert.ok(!live(at + 60_000).has(changedKey),
    "one minute later, a CHANGED marker set reaches the holder on the next tick -- the half a careless "
    + "fix would break by keying on the row instead of on what it carries");
});

test("#2110: two markers on one row are ONE order naming both, keyed on the pair", () => {
  const [order, ...rest] = claimedRowAmendedOrders(
    [heldRow(1918, "orchestrator", { blockedBy: { nodes: [{ number: 2100, state: "OPEN" }] } })],
    withComments(1918, [CLAIM_RECORD, CONSTRAINT]));
  assert.deepEqual(rest, [], "one row, one order");
  assert.equal(order?.causeKey, "orchestrator/claimed-row-amended/row-1918/IC_constraint+blocked.2100");
  assert.match(order?.prompt ?? "", /and an open `blockedBy` edge on #2100/);
});

test("#2110: the per-tick cap applies, so one bad morning cannot wake a session nine times", () => {
  const rows = Array.from({ length: MAX_ROW_ORDERS_PER_TICK + 3 },
    (_unused, i) => heldRow(3000 + i, "worker-capture", { body: "Constraint: read this.\n" }));
  assert.equal(claimedRowAmendedOrders(rows, []).length, MAX_ROW_ORDERS_PER_TICK);
});

test("#2110: claimed-row-amended is a FINISH cause, and a drain is where withholding it costs most", () => {
  assert.ok(CAUSES.includes("claimed-row-amended"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!START_CAUSES.includes("claimed-row-amended"),
    "its subject is a row the session ALREADY HOLDS -- and a window exists to LAND work in flight, which "
    + "is exactly when a build finished against an unread rule is least affordable");
});

test("#2110: decide() routes it, ahead of blocker-cleared and every cause that offers new work", () => {
  const held = heldRow(2099, "worker-capture", { ...blockedByClosed });
  const orders = decide({ prs: [], readyRows: [], openRows: [held],
    claimedComments: withComments(2099, [CLAIM_RECORD, CONSTRAINT]) });
  const causes = orders.map((o) => o.cause);
  assert.ok(causes.includes("claimed-row-amended"),
    "before this, the gate could see the row change and had nobody to tell");
  assert.ok(causes.indexOf("claimed-row-amended") < causes.indexOf("blocker-cleared"),
    "an unread constraint means work in progress is being done against a rule nobody applied; a cleared "
    + "blocker merely means work can start again and loses nothing by waiting a tick");
  assert.equal(orders.find((o) => o.cause === "claimed-row-amended")?.session, "worker-capture");
});

test("#2110: a caller that could not read the comments still sees the body and edge markers", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [],
    openRows: [heldRow(2099, "worker-capture")] }).map((o) => o.cause), [],
    "no comments, no body line, no open edge -- nothing to say");
  const [order] = claimedRowAmendedOrders(
    [heldRow(1918, "orchestrator", { blockedBy: { nodes: [{ number: 2100, state: "OPEN" }] } })], []);
  assert.equal(order?.cause, "claimed-row-amended",
    "the edge rides the read that already happened, so a refused comments page cannot silence it");
});

test("#2110: the claimed-row read is ONE call, filtered server-side, and refuses to `null`", () => {
  const calls: string[][] = [];
  const rows = readClaimedRowComments((commandArguments: string[]) => {
    calls.push(commandArguments);
    return connectionOf([{ number: 2099, comments: [CLAIM_RECORD] }]);
  });
  assert.equal(calls.length, 1, "one call for the whole claimed population -- never one per row");
  assert.deepEqual(readsRowsByLabel(calls[0]), { label: "in-progress", state: "OPEN" });
  assert.match(calls[0].join(" "), /comments\(first:\d+\)\{nodes\{id body createdAt author\{login\}\}\}/, "and it asks for the comments, which is the whole point of the read");
  assert.equal(rows?.length, 1);
  assert.deepEqual(rows?.[0].comments, [CLAIM_RECORD], "the comments come back as the array the comparisons read, not as a `{ nodes }` connection");
  assert.equal(readClaimedRowComments(() => { throw new Error("HTTP 403"); }), null,
    "#1286's rule: a refused read is `null` and never `[]` -- a refusal that reads as an empty page "
    + "reports every claimed row as unamended");
});

test("#2110: main pays for it only when something is actually claimed", () => {
  const gate = workGateSource();
  assert.equal(gate.match(/(?<!`)readClaimedRowComments\(run\)/g)?.length, 1,
    "exactly one call site, and it is inside the condition below -- a second is a second price");
  assert.match(gate, /const isHeld = openRows\.some\(\(r\) => labelsOf\(r\)\.includes\(CLAIM_LABEL\)\);\s*\n\s*return isHeld \? readClaimedRowComments\(run\) : null;/,
    "the condition is answered from rows already in hand, so asking it costs no call of its own");
  assert.equal(GH_READS.unconditional.length, 14,
    "#2110 adds no UNCONDITIONAL read -- the comment page is conditional on a claim existing");
});
