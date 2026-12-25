// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { route, engineerEligibility, b2Verdict } from "../../wake/exit-and-limits.ts";
import { deliveryCounts, RESET, ledgerKeyOf } from "../../wake/seat-reset.ts";
import { readLedger, ledgerLine } from "../../wake/session-endings.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { deliver, agents, ROSTER, refusalText, recordingHerdr, ROW_ORDER, forge } from "./stand-ins-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());

const REVIEW_REFUSED = { number: 2213, head: "a".repeat(40), reviewDecision: "CHANGES_REQUESTED", dispute: null };

/** A row whose PR is open and unanswered: `worker-judge`'s shape. */
const ROW_REVIEW_REFUSED = { number: 2155, declaresPaths: true, subIssues: 0,
  closingPr: { state: "OPEN" as const }, openPrNumber: 2213, openPrReview: REVIEW_REFUSED };

/** A row with files owed and no PR: `worker-tooling`'s shape. */
const ROW_IN_BUILD = { number: 1926, declaresPaths: true, subIssues: 0, closingPr: undefined };

/** A held row that blocks nothing: proposed, and its PR is not refused. */
const ROW_FINE = { number: 2000, declaresPaths: true, subIssues: 0, closingPr: { state: "MERGED" as const } };

const ALL_IDLE = agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "idle" });

/**
 * What B2 would refuse each engineer for, or null when it would not. The pool skips a refused engineer, because each such delivery spends a model turn to learn what needs no model.
 */
const VERDICTS: Record<string, string | null> = {
  "worker-capture": "holds #1926 in build", "worker-judge": "CHANGES_REQUESTED on #2213", "worker-tooling": null,
};

test("#2226 (1): an IDLE engineer that B2 refuses is not the pool's pick -- the Open-check, inverted", () => {
  const idle = agents({ "worker-judge": "idle" });
  assert.deepEqual(route("engineers", idle, { roster: ["worker-judge"] }), { label: "worker-judge" },
    "unchanged when nobody says otherwise -- this is the row's Open-check reading");
  const got = route("engineers", idle, { roster: ["worker-judge"], ineligibleReason: () => "CHANGES_REQUESTED on #2213" });
  assert.ok("refusal" in (got as object), `must not return ${JSON.stringify(got)}: B2 refuses it the instant it acts`);
});

test("#2226 (2): the row is still OFFERED to an eligible engineer -- a routing fix, not a queue cut", () => {
  const got = route("engineers", ALL_IDLE, { roster: ROSTER, ineligibleReason: (label) => VERDICTS[label] });
  assert.deepEqual(got, { label: "worker-tooling" },
    "the first two are refused and the THIRD is not, so the row goes there rather than nowhere");
  const second = route("engineers", agents({ "worker-capture": "idle", "worker-judge": "idle" }), { roster: ["worker-judge", "worker-capture"], ineligibleReason: (label) => (label === "worker-judge" ? "holds #1 in build" : null) });
  assert.deepEqual(second, { label: "worker-capture" }, "roster order still decides among the eligible");
});

test("#2226 (3): a pool with NO eligible engineer says WHY each was skipped, both arms of B2", () => {
  const refusal = refusalText(route("engineers", ALL_IDLE, { roster: ROSTER, ineligibleReason: (label) => VERDICTS[label] ?? "holds #9 in build" }));
  assert.match(refusal, /worker-capture=holds #1926 in build/);
  assert.match(refusal, /worker-judge=CHANGES_REQUESTED on #2213/);
  assert.doesNotMatch(refusal, /=idle/, "`worker-judge=idle` is the liveness reading this row says was not the point");
  assert.match(refusal, /no engineer is idle and allowed to claim/);
});

test("#2226 (3): a busy engineer still reads as its liveness, and is never asked about eligibility", () => {
  const asked: string[] = [];
  const refusal = refusalText(route("engineers", agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "blocked" }), { roster: ROSTER, ineligibleReason: (label) => { asked.push(label); return "CHANGES_REQUESTED on #2213"; } }));
  assert.deepEqual(asked, ["worker-judge"], "a lookup costs API calls, which a session that cannot be woken never earns");
  assert.match(refusal, /worker-capture=working, worker-judge=CHANGES_REQUESTED on #2213, worker-tooling=blocked/);
});

test("#2226: NAMED-session orders are untouched -- eligibility is a POOL question", () => {
  const got = route("worker-judge", agents({ "worker-judge": "idle" }), { roster: ROSTER, ineligibleReason: () => "refused" });
  assert.deepEqual(got, { label: "worker-judge" }, "an order addressed to one session already chose it");
});

test("#2226: `b2Verdict` names each arm from the SHIPPED decider, and is null where B2 is not", () => {
  assert.equal(b2Verdict([ROW_IN_BUILD]), "holds #1926 in build");
  assert.equal(b2Verdict([ROW_REVIEW_REFUSED]), "CHANGES_REQUESTED on #2213");
  assert.equal(b2Verdict([ROW_FINE]), null, "positive control: a session holding a delivered row may claim");
  assert.equal(b2Verdict([]), null, "and one holding nothing");
  assert.equal(b2Verdict([{ ...ROW_REVIEW_REFUSED, openPrReview: { ...REVIEW_REFUSED, reviewDecision: "APPROVED" } }]),
    null, "a review that is not a refusal blocks nothing");
});

test("#2226 (4): a lookup that CANNOT ASK does not refuse -- pinned in both directions", () => {
  const warned: string[] = [];
  const cannotAsk = engineerEligibility({ lookup: () => null, warn: (line) => { warned.push(line); } });
  assert.equal(cannotAsk("worker-judge"), null, "B2 fails open: an outage must not stop engineers being woken");
  assert.match(warned.join(""), /could not read the rows "worker-judge" holds/, "and the quiet offer is SAID");
  assert.deepEqual(route("engineers", agents({ "worker-judge": "idle" }), { roster: ["worker-judge"], ineligibleReason: cannotAsk }),
    { label: "worker-judge" });
  const refusing = engineerEligibility({ lookup: () => [ROW_IN_BUILD], warn: () => {} });
  assert.equal(refusing("worker-judge"), "holds #1926 in build");
});

test("#2226: eligibility is read ONCE per session per tick, and for the session asked", () => {
  const calls: string[] = [];
  const reader = engineerEligibility({ lookup: (label: string) => { calls.push(label); return [ROW_FINE]; } });
  for (let i = 0; i < 3; i += 1) reader("worker-judge");
  reader("worker-tooling");
  assert.deepEqual(calls, ["worker-judge", "worker-tooling"], "a tick with 29 orders is not 29 lookups");
});

test("#2226: `deliver` skips the refused engineer, wakes the eligible one, and names the skip when none", () => {
  const herdr = recordingHerdr();
  const got = deliver([ROW_ORDER], { agents: ALL_IDLE, roster: ROSTER }, { run: herdr.run, ineligibleReason: (label) => VERDICTS[label] });
  assert.deepEqual(got.sent, ["worker-tooling <- engineers/ready-row-unclaimed/2131"]);
  assert.equal(herdr.said("agent prompt").length, 2, "one /clear and one order, both to the ELIGIBLE session");
  assert.ok(herdr.said("agent prompt").every((line) => line.includes("worker-tooling")), "never to a refused one");

  const none = recordingHerdr();
  const idle = agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "idle" });
  const refused = deliver([ROW_ORDER], { agents: idle, roster: ROSTER }, { run: none.run, ineligibleReason: () => "CHANGES_REQUESTED on #2213", claimable: () => "held" });
  assert.deepEqual(none.said("agent prompt"), [], "no order reaches a session that will refuse it");
  assert.match(refused.refused[0], /CHANGES_REQUESTED on #2213/, "and the undelivered line says why, not silence");
  assert.deepEqual(refused.sent, []);
});

test("#2226 (5): a POOL delivery records its RECIPIENT; a named one records nothing extra", () => {
  const recorded: [string, string | undefined][] = [];
  const herdr = recordingHerdr();
  deliver([ROW_ORDER, { ...ROW_ORDER, session: "orchestrator", causeKey: "orchestrator/x/1" }], { agents: agents({ "worker-judge": "idle", orchestrator: "idle" }), roster: ROSTER }, { run: herdr.run, record: (key, { recipient } = {}) => { recorded.push([key, recipient]); } });
  assert.deepEqual(recorded, [["engineers/ready-row-unclaimed/2131", "worker-judge"], ["orchestrator/x/1", undefined]]);
});

test("#2226 (5): the recipient rides AFTER the key, so no reader counts it as a different cause", () => {
  const now = Date.now();
  const key = "engineers/ready-row-unclaimed/2155";
  assert.equal(ledgerLine(now, key, { recipient: "worker-judge" }), `${now}\t${key}\tworker-judge\n`);
  assert.equal(ledgerLine(now, key), `${now}\t${key}\n`, "the line older readers wrote is unchanged");
  assert.equal(ledgerKeyOf(`${key}\tworker-judge`), key);
  assert.equal(ledgerKeyOf(`${RESET}\t${key}`), `${RESET}\t${key}`, "a RESET marker keeps its own shape");
  const raw = [ledgerLine(now - 3000, key, { recipient: "worker-judge" }), ledgerLine(now - 2000, key, { recipient: "worker-tooling" }),
    ledgerLine(now - 1000, "other/key")].join("");
  assert.deepEqual([...readLedger("x", { read: () => raw })].toSorted(compareCodeUnits), [key, "other/key"],
    "two recipients of ONE cause are one cause: the dedupe must not change");
  assert.equal(deliveryCounts("x", () => raw).get(key), 2, "and the breaker counts them together");
  const reset = raw + `${now}\t${RESET}\t${key}\n` + ledgerLine(now, key, { recipient: "worker-judge" });
  assert.equal(deliveryCounts("x", () => reset).get(key), 1, "a RESET still ends the run when lines carry recipients");
});

/**
 * Holds row #1926 in build for `worker-judge`, in the fake code host. Its Region names a path under `docs/`, which both repositories track, because `declaredRegionFiles` recognises only tracked files and a row declaring none is not in build.
 */
function holdsRowInBuild() {
  const world = forge();
  world.repo = REPO;
  world.rows.set(1926, fakeRow(world, 1926, { body: "## Region\n\n- docs/messaging.md\n", labels: ["in-progress", "session:worker-judge"] }));
  return world;
}

test("#2226: `deliver` handed the DEFAULT eligibility refuses the engineer that holds a row in build, says why, and records nothing", () => {
  holdsRowInBuild();
  const herdr = recordingHerdr();
  const recorded: string[] = [];
  const got = deliver([{ ...ROW_ORDER, session: "engineers" }], { agents: agents({ "worker-judge": "idle" }), roster: ["worker-judge"] }, { run: herdr.run, record: (key) => { recorded.push(key); }, ineligibleReason: engineerEligibility({ warn: () => {} }), claimable: () => "held" });
  assert.match(got.refused.join("\n"), /engineers\/ready-row-unclaimed\/2131: no engineer is idle and allowed to claim \(worker-judge=holds #1926 in build\)/,
    `the refusal must carry B2's verdict; got ${JSON.stringify(got.refused)}`);
  assert.deepEqual(got.sent, []);
  assert.deepEqual(herdr.said("agent prompt"), [], "no order reaches a session that will refuse it");
  assert.deepEqual(recorded, [], "and nothing was recorded as delivered, so the next tick re-offers it");
});

test("#2226: the same default eligibility OFFERS the order to an engineer that holds nothing", () => {
  forge();
  const herdr = recordingHerdr();
  const got = deliver([{ ...ROW_ORDER, session: "engineers" }], { agents: agents({ "worker-judge": "idle" }), roster: ["worker-judge"] }, { run: herdr.run, ineligibleReason: engineerEligibility({ warn: () => {} }) });
  assert.deepEqual(got.sent, ["worker-judge <- engineers/ready-row-unclaimed/2131"], "positive control: the verdict above is the held row's, not a refusal of everything");
});
