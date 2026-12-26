// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `deliver` is handed a recording `run` for herdr, a fake claimer and a `readRow` seam; nothing here reaches `gh` or `herdr`
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver } from "../wake/fyi-queue.ts";
import { spawnableRole, type ClaimedRow, type SpawnClaimer } from "../wake/pull-request-spawn-orders.ts";
import { SPAWN_CAUSES } from "../wake/exit-and-limits.ts";
import { fleetOrLabAcceptance } from "../acceptance-commands/command-classes-and-declarations.ts";
import { RESOURCES } from "../project/project-vocabulary.ts";
import { laneReason } from "../row-claim/runner-rule.ts";
import { readStandIns, writeStandIn } from "../row-claim/lane-stand-in.ts";
import { CEO_ONE_SHOT_SPAWN_CAUSES, createCeoOneShot, ceoOneShotEnabled, withCeoOneShot } from "./ceo-one-shot.ts";
import { startedPanes } from "../packaging/started-programs/started-pane.ts";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";
import { moduleSource } from "../lib/source-reading/source-text-reads.ts";
import type { BriefedOrder, LaneFixture, LiveSeat } from "./index.types.ts";
import type { ClaimRefusal, OrderLike, RecordCheck } from "./ceo-one-shot.types.ts";

const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];
const held = STANDING.map((label) => ({ label, status: "working" }));
const KEY = "ceo/ready-row-unclaimed/agent-org#914";
/** The order `work-gate` writes for a ready `lane:ceo` row of the atomaut tracker, as a literal (the shape `ready-row-unclaimed` has for every lane). */
const GATE_ORDER = {
  session: "ceo", cause: "ready-row-unclaimed", causeKey: KEY, subject: "row-agent-org-914", title: "A lane:ceo row that carries a path runs as a one-shot session",
  discriminator: "agent-org#914", prompt: "Ready row agent-org#914 is unclaimed: A lane:ceo row that carries a path runs as a one-shot session. Claim it as `<you>`.\n",
};
const GATE_ORDER_LITERAL = '{"session":"ceo","cause":"ready-row-unclaimed","causeKey":"ceo/ready-row-unclaimed/agent-org#914",'
  + '"subject":"row-agent-org-914","title":"A lane:ceo row that carries a path runs as a one-shot session","discriminator":"agent-org#914",'
  + '"prompt":"Ready row agent-org#914 is unclaimed: A lane:ceo row that carries a path runs as a one-shot session. Claim it as `<you>`.\\n"}';
const SEAT = "worker-agent-org-914";
const PLAIN_BODY = "## Region\n\nREADME.md\n\n## Acceptance\n\n```bash\nnpx rstest run src/x.test.ts\n```\n";
const FLEET_BODY = "## Region\n\nREADME.md\n\n## Acceptance\n\n```bash\npnpm run lab:status\n```\n";
/** A DECISION row: its Region says the deliverable is not a commit, so there is no path to follow and the standing seat keeps it. */
const DECISION_BODY = "## Region\n\nIts deliverable is not a commit: the ceo decides whether to take the funding.\n\n## Acceptance\n\n```bash\nnpx rstest run src/x.test.ts\n```\n";
/** A row whose body has no Region section at all: nothing to follow, so it is a decision too. */
const NO_REGION_BODY = "## Acceptance\n\n```bash\nnpx rstest run src/x.test.ts\n```\n";
/** The row the gate order is about, as `wake.ts`'s `rowRefOfOrder` names it. */
const ROW = { key: "agent-org", number: 914 };
/** The root files a test names, so the path rule is read without the project's tree. */
const ROOT_FILES = new Set(["README.md"]);

/**
 * Whether a module builds its lane from `oneShotFactory` and writes no order literal of its own.
 * @param source the module's text
 */
const isBuiltFromFactory = (source: string) => source.includes("oneShotFactory(") && !/session: "engineers"/.test(source);

/** Runs `run` with a scratch store, removed afterwards even when `run` throws. */
function withScratch(run: (store: ReturnType<typeof scratch>) => void) {
  const store = scratch();
  try {
    run(store);
  } finally {
    store.done();
  }
}

/** A scratch directory and its record file. */
function scratch() {
  const directory = mkdtempSync(join(tmpdir(), "ceo-one-shot-"));
  return { dir: directory, path: join(directory, "lane-stand-ins.json"), done: () => rmSync(directory, { recursive: true, force: true }) };
}

function assertFlagOffDeliversLikeBefore(path: string) {
  const before = deliver([GATE_ORDER] as never, { agents: held, roster: STANDING }, { sleep: () => {}, run: herdr().run });
  const after = drive([GATE_ORDER], { path, enabled: false });
  assert.deepEqual(after.got, before, "the outcome is what it was before this change");
  assert.equal(after.calls.filter((a) => a.join(" ").includes("workspace create")).length, 0, "nothing was started");
}

/**
 * One tick's delivery of `orders` through the real `deliver`, with a claimer that notes what the record file held when the claim was made.
 * @param orders the orders the gate wrote
 * @param given the delivery's inputs
 * @param given.path the record file
 * @param given.body the row's body, as the reader returns it
 * @param given.live the other sessions already running, with their status
 * @param given.enabled whether the one-shot flag is on
 * @param given.write the record writer, replaced by a test that counts its calls
 * @param given.refuseClaim whether the claim is refused
 */
function drive(orders: readonly object[], { path, body = PLAIN_BODY, live = [], enabled = true, write, refuseClaim = false }:
  LaneFixture) {
  const recorder = herdr();
  const heldAtClaim: ReturnType<typeof readStandIns>[] = [];
  const claimed: ClaimedRow = { row: 914, key: "agent-org", branch: "agent/a-lane-ceo-row-agent-org-914", worktree: "/tmp/wt-agent-org-914", launchDir: "/tmp" };
  const claimer: SpawnClaimer = {
    claim: () => { heldAtClaim.push(readStandIns(path)); return refuseClaim ? { refusal: "the claim was refused" } : claimed; },
    release: () => "", tier: () => null,
  };
  const oneShot = createCeoOneShot({ readRow: () => ({ body }), path, write });
  const ready = withCeoOneShot(orders as OrderLike[], { enabled: () => enabled, rowOf: () => ROW, rootFiles: ROOT_FILES, readRow: () => ({ body }) });
  const got = deliver(ready as never, { agents: [...held, ...live], roster: STANDING }, { sleep: () => {}, run: recorder.run, claimer, ceoOneShot: oneShot, claimable: () => null });
  return { ...recorder, got, ready, heldAtClaim };
}

/** A recording herdr that answers workspace creation and reports a started pane ready. */
function herdr() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    return arguments_.join(" ").includes("workspace create")
      ? JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } }) : "{}";
  };
  return { run, calls, prompt: (label: string) => calls.find((a) => a[3] === "prompt" && a[4] === label && a[5] !== "/clear")?.[5] };
}

/** These subtests drive a spawn for agent-org#914 or read the vocabulary the fixture declares empty. The fixture has ONE tracker (key ""), so `worker-agent-org-914` names no spare (arm-pr.ts `familyMember`) and the spawn is refused; its `vocabulary.resources` is `[]`, so FLEET_LAB_PATTERNS is empty and `fleetOrLabAcceptance` matches nothing. a11ign's declarations carry both, and the subtests run there. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture declares ONE tracker (key \"\"), so worker-agent-org-914 names no spare family member and the spawn is refused; its vocabulary.resources is [], so FLEET_LAB_PATTERNS is empty and fleetOrLabAcceptance matches no command";

test("flag OFF: the order is byte-identical to the order at origin/main, and so is what deliver does with it", () => {
  assert.ok(Buffer.byteLength(GATE_ORDER_LITERAL) > 100, "the pinned literal is not empty, so an empty order cannot pass");
  assert.equal(JSON.stringify(GATE_ORDER), GATE_ORDER_LITERAL, "the fixture IS the literal");
  const off = withCeoOneShot([GATE_ORDER], { enabled: () => false });
  assert.equal(JSON.stringify(off[0]), GATE_ORDER_LITERAL);
  const orders = [GATE_ORDER];
  assert.equal(withCeoOneShot(orders, { enabled: () => false }), orders, "the very array comes back");
  withScratch((store) => assertFlagOffDeliversLikeBefore(store.path));
});

test("flag ON: the order is addressed to engineers with the sibling cause and briefRole ceo, and the prompt names ceo.md and not engineer.md", { skip: SKIP_FIXTURE }, () => {
  const on = withCeoOneShot([GATE_ORDER], { enabled: () => true, rowOf: () => ROW, rootFiles: ROOT_FILES, readRow: () => ({ body: PLAIN_BODY }) })[0] as typeof GATE_ORDER & BriefedOrder;
  assert.equal(on.session, "engineers");
  assert.equal(on.cause, CEO_ONE_SHOT_SPAWN_CAUSES[0]);
  assert.equal(on.briefRole, "ceo");
  assert.equal(on.causeKey, KEY, "the ledger's identity and the row the claim reads are the standing order's own");
  assert.equal(on.prompt, GATE_ORDER.prompt);
  withScratch((store) => assertCeoPromptNamesCeoMd(store.path));
});

function assertCeoPromptNamesCeoMd(path: string) {
  const run = drive([GATE_ORDER], { path });
  assert.deepEqual(run.got.sent, [`${SEAT} <- ${KEY} (STARTED sonnet/high)`], JSON.stringify(run.got));
  const prompt = String(run.prompt(SEAT));
  assert.match(prompt, /roles\/ceo\.md/);
  assert.doesNotMatch(prompt, /engineer\.md/);
  const engineer = drive([{ ...GATE_ORDER, session: "engineers" }], { path });
  const control = String(engineer.prompt(SEAT));
  assert.match(control, /roles\/engineer\.md/, "NEGATIVE CONTROL: the engineer order names engineer.md");
  assert.doesNotMatch(control, /ceo\.md/);
}

test("flag ON, a fleet-or-lab row while one ceo run is live: the order is held and names the live run; with no live run it is spawned", { skip: SKIP_FIXTURE }, () => {
  assert.notEqual(fleetOrLabAcceptance(FLEET_BODY), null, "premise: the fixture's Acceptance names a FLEET_LAB_PATTERNS command");
  assert.equal(fleetOrLabAcceptance(PLAIN_BODY), null, "premise: and the plain one does not");
  withScratch((store) => assertFleetRowHeldWhileRunLive(store.path));
});

function assertFleetRowHeldWhileRunLive(path: string) {
  writeStandIn({ seat: "worker-agent-org-913", row: 913, owner: "ceo" }, { path });
  const live = [{ label: "worker-agent-org-913", status: "working" }];
  const second = drive([GATE_ORDER], { path, body: FLEET_BODY, live });
  assert.deepEqual(second.got.sent, []);
  assert.match(second.got.refused.join("\n"), /held: .*worker-agent-org-913 for #913/);
  assert.equal(second.calls.filter((a) => a.join(" ").includes("workspace create")).length, 0, "no pane was opened");
  assert.deepEqual(readStandIns(path).map((r) => r.seat), ["worker-agent-org-913"], "and no record was written for the held row");
  assert.deepEqual(drive([GATE_ORDER], { path, body: FLEET_BODY, live: [] }).got.sent, [`${SEAT} <- ${KEY} (STARTED sonnet/high)`]);
  assert.deepEqual(drive([GATE_ORDER], { path, body: PLAIN_BODY, live }).got.sent, [`${SEAT} <- ${KEY} (STARTED sonnet/high)`]);
}

test("flag ON: an IDLE standing engineer is never given the one-shot order; the row's own seat is started instead", { skip: SKIP_FIXTURE }, () => {
  withScratch((store) => assertIdleStandingSeatIsSkipped(store.path));
});

function assertIdleStandingSeatIsSkipped(path: string) {
  const idle = [{ label: "worker-capture", status: "idle" }];
  const recorder = herdr();
  const claimer: SpawnClaimer = { claim: () => ({ row: 914, key: "agent-org", branch: "agent/b", worktree: "/tmp/wt-agent-org-914", launchDir: "/tmp" }), release: () => "", tier: () => null };
  const oneShot = createCeoOneShot({ readRow: () => ({ body: PLAIN_BODY }), path });
  const ready = withRowBody(PLAIN_BODY);
  const got = deliver(ready as never, { agents: [{ label: "worker-capture", status: "idle" }, ...held.slice(1)], roster: STANDING }, { sleep: () => {}, run: recorder.run, claimer, ceoOneShot: oneShot, claimable: () => null });
  assert.deepEqual(got.sent, [`${SEAT} <- ${KEY} (STARTED sonnet/high)`], JSON.stringify(got));
  assert.equal(recorder.prompt("worker-capture"), undefined, "the idle standing seat was not typed into");
  assertPlainOrderReachesIdleSeat(idle);
}

function withRowBody(body: string) {
  return withCeoOneShot([GATE_ORDER], { enabled: () => true, rowOf: () => ROW, rootFiles: ROOT_FILES, readRow: () => ({ body }) });
}

function assertPlainOrderReachesIdleSeat(idle: LiveSeat[]) {
  const plain = herdr();
  const control = deliver([{ ...GATE_ORDER, session: "engineers" }] as never, { agents: idle, roster: STANDING }, { sleep: () => {}, run: plain.run });
  assert.match(control.sent.join("\n"), /^worker-capture <- /);
}

test("flag ON: a row under a future Fleet-hold-until is held; one whose hold has passed is not", { skip: SKIP_FIXTURE }, () => {
  withScratch((store) => assertHoldDateDecidesRefusal(store.path));
});

function assertHoldDateDecidesRefusal(path: string) {
  const future = `${PLAIN_BODY}\nFleet-hold-until: 2999-01-01T00:00:00Z\n`;
  const past = `${PLAIN_BODY}\nFleet-hold-until: 2001-01-01T00:00:00Z\n`;
  assert.match(drive([GATE_ORDER], { path, body: future }).got.refused.join("\n"), /Fleet-hold-until: 2999-01-01T00:00:00Z/);
  assert.equal(drive([GATE_ORDER], { path, body: past }).got.sent.length, 1);
}

test("flag ON: a row that cannot be read is held, not guessed", () => {
  const unreadable = createCeoOneShot({ readRow: () => { throw new Error("gh: rate limited"); }, path: "/nonexistent/lane-stand-ins.json" });
  assert.match(String(unreadable.hold({ key: "agent-org", number: 914 }, SEAT, [])), /could not be read \(gh: rate limited\).*held, not guessed/);
});

const problems = (source: string) => (source.includes('export const SPAWN_CAUSES = Object.freeze(["ready-row-unclaimed"]);') ? [] : ["SPAWN_CAUSES is not exactly [\"ready-row-unclaimed\"]"]);

test("SPAWN_CAUSES is still exactly [\"ready-row-unclaimed\"], and a fixture copy that adds the new cause to it fails the check", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual([...SPAWN_CAUSES], ["ready-row-unclaimed"]);
  assert.ok(SPAWN_CAUSES.every((cause) => !CEO_ONE_SHOT_SPAWN_CAUSES.includes(cause)), "the two lists share no cause");
  const source = moduleSource("wake.ts");
  assert.deepEqual(problems(source), []);
  const widened = source.replace('Object.freeze(["ready-row-unclaimed"])', () => `Object.freeze(["ready-row-unclaimed", "${CEO_ONE_SHOT_SPAWN_CAUSES[0]}"])`);
  assert.notEqual(widened, source, "the negative control's fixture really differs");
  assert.deepEqual(problems(widened), ["SPAWN_CAUSES is not exactly [\"ready-row-unclaimed\"]"]);
  assert.match(String((spawnableRole({ ...GATE_ORDER, cause: CEO_ONE_SHOT_SPAWN_CAUSES[0], session: "ceo" }, [], { roster: STANDING }) as ClaimRefusal).refusal), /pilot covers the engineer pool/);
  const role = spawnableRole({ session: "engineers", causeKey: KEY, cause: CEO_ONE_SHOT_SPAWN_CAUSES[0] }, [], { roster: STANDING });
  assert.deepEqual(role, { role: SEAT }, "a ceo one-shot run takes the spare named for its row even when a standing address is free");
  assert.notDeepEqual(spawnableRole({ session: "engineers", causeKey: KEY, cause: "ready-row-unclaimed" }, [], { roster: STANDING }), { role: SEAT }, "the control: an engineer order takes the free standing address");
});

test("flag ON: the spawn path writes a record naming the seat, the row and ceo BEFORE the claim, and the REAL laneReason honours that record", { skip: SKIP_FIXTURE }, () => {
  const live = ["ceo", "product-manager", "orchestrator", "liaison"];
  const labels = ["lane:ceo", "in-progress"];
  withScratch((store) => assertRecordWrittenBeforeClaim(store.path, live, labels));
});

function assertRecordWrittenBeforeClaim(path: string, live: string[], labels: string[]) {
  assert.equal(readStandIns(path).length, 0, "premise: no record yet");
  const standIns = readStandIns(path);
  assert.match(String(laneReason(labels, SEAT, { liveSessions: live, standIns, row: 914 })), /ceo's lane/, "the positive control: with no record the seat is refused");
  const run = drive([GATE_ORDER], { path });
  assert.equal(run.got.sent.length, 1, JSON.stringify(run.got));
  assert.equal(run.heldAtClaim.length, 1);
  assert.deepEqual(run.heldAtClaim[0].map(({ seat, row, owner }) => ({ seat, row, owner })), [{ seat: SEAT, row: 914, owner: "ceo" }], "the claim found the record already written");
  assertRecordHonouredByLaneReason(path, live, labels);
}

function assertRecordHonouredByLaneReason(path: string, live: string[], labels: string[]) {
  const records = readStandIns(path);
  assert.equal(laneReason(labels, SEAT, { liveSessions: live, standIns: records, row: 914 }), null, "the seat's claim of the row is not refused");
  assert.match(String(laneReason(labels, "worker-capture", { liveSessions: live, standIns: records, row: 914 })), /ceo's lane/, "a standing non-ceo session is still refused");
  assert.match(String(laneReason(labels, SEAT, { liveSessions: live, standIns: records, row: 915 })), /ceo's lane/, "and the seat is refused another row");
}

test("flag ON, the claim refused: the record is taken back, so none outlives a seat that never ran", { skip: SKIP_FIXTURE }, () => {
  withScratch((store) => assertRefusedClaimLeavesNoRecord(store.path));
});

function assertRefusedClaimLeavesNoRecord(path: string) {
  const run = drive([GATE_ORDER], { path, refuseClaim: true });
  assert.equal(run.got.sent.length, 0);
  assert.equal(run.heldAtClaim[0].length, 1, "premise: it was there at the claim");
  assert.deepEqual(readStandIns(path), []);
}

test("flag OFF: no record is written (the writer is not called); the control that ignores the flag calls it", { skip: SKIP_FIXTURE }, () => {
  withScratch((store) => assertFlagOffWritesNothing(store.path));
});

function assertFlagOffWritesNothing(path: string) {
  assertNoRecordWritten({ enabledInTransform: false, path });
  assert.throws(() => {
    assertNoRecordWritten({ enabledInTransform: true, path });
  }, /the writer was called with the flag off/);
  assert.deepEqual(readStandIns(path), [], "and the real writer was never reached either");
}

function assertNoRecordWritten({ enabledInTransform, path }: RecordCheck) {
  const calls: object[] = [];
  const write = ((record: object) => { calls.push(record); }) as unknown as typeof writeStandIn;
  drive([GATE_ORDER], { path, enabled: enabledInTransform, write });
  assert.deepEqual(calls, [], "the writer was called with the flag off");
  return calls;
}

test("the flag is exactly `true` in the host declaration: absent, false, a string and an unreadable file are off", () => {
  const said: string[] = [];
  const read = (json: string) => ({ path: "host.json", read: () => json, log: (line: string) => { said.push(line); } });
  assert.equal(ceoOneShotEnabled(read('{"workers":{"ceoOneShot":true}}')), true);
  assert.equal(ceoOneShotEnabled(read("{}")), false);
  assert.equal(ceoOneShotEnabled(read('{"workers":{"ceoOneShot":false}}')), false);
  assert.equal(ceoOneShotEnabled(read('{"workers":{"ceoOneShot":"yes"}}')), false);
  assert.equal(ceoOneShotEnabled(read("{not json")), false);
  assert.ok(said.some((line) => /not true or false/.test(line)) && said.some((line) => /could not be read/.test(line)), "a flag meant to be on and not read is said");
});

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The text of `ROUTED_TO`, `fleetOrLabAcceptance` and `FLEET_LAB_PATTERNS`' derivation, as source text and as the values the patterns hold.
 * @param workGate the text of the work-gate source
 * @param acceptance the text of the acceptance-commands source
 */
function untouchedRules(workGate: string, acceptance: string): Record<string, string> {
  const routed = /^export const ROUTED_TO = .*;$/m.exec(workGate)?.[0] ?? "";
  const start = acceptance.indexOf("export function fleetOrLabAcceptance(");
  const function_ = start === -1 ? "" : acceptance.slice(start, acceptance.indexOf("\n}\n", start) + 3);
  const binding = /^(?:export )?const \{ patterns: FLEET_LAB_PATTERNS.*$/m.exec(acceptance)?.[0] ?? "";
  const values = RESOURCES.map(({ pattern, reason, named }) => `${pattern.source}/${pattern.flags}\t${reason}\t${named}`).join("\n");
  return { ROUTED_TO: sha(routed), fleetOrLabAcceptance: sha(function_), "FLEET_LAB_PATTERNS binding": sha(binding), "FLEET_LAB_PATTERNS values": sha(values) };
}

const PINNED = {
  ROUTED_TO: "753541140a11e726955715640e10f9a0f987469424f4b5bd2b9ce5fbd60f5293",
  fleetOrLabAcceptance: "dde6be398445a21090a6bd2ac28e74f0beca8bb81aa62b89948d7fae5c6bf009",
  "FLEET_LAB_PATTERNS binding": "b948efc4ede89a2f8cf88d209aceeef1379f062b278d7a2e79143f85b7953904",
  "FLEET_LAB_PATTERNS values": "bc781e8411db5a05fd4fbbfa75affd684e56b4039081f28865859bd1be33c860",
};

test("ROUTED_TO, FLEET_LAB_PATTERNS and fleetOrLabAcceptance are byte-identical to origin/main; an edited fixture fails the check", { skip: SKIP_FIXTURE }, () => {
  const workGate = workGateSource();
  const acceptance = moduleSource("specs/acceptance-commands.ts");
  assert.deepEqual(untouchedRules(workGate, acceptance), PINNED);
  const edited = untouchedRules(workGate.replace('Object.freeze(["orchestrator"])', 'Object.freeze(["orchestrator", "worker-capture"])'), acceptance);
  assert.notEqual(edited.ROUTED_TO, PINNED.ROUTED_TO);
  assert.equal(edited.fleetOrLabAcceptance, PINNED.fleetOrLabAcceptance);
  const loosened = untouchedRules(workGate, acceptance.replace("const matched = section === null ? null : patternReason(section, patterns);", "const matched = null;"));
  assert.notEqual(loosened.fleetOrLabAcceptance, PINNED.fleetOrLabAcceptance);
  assert.equal(loosened.ROUTED_TO, PINNED.ROUTED_TO);
  const rebound = untouchedRules(workGate, acceptance.replace("resourcePatternsFrom(RESOURCES);", "resourcePatternsFrom([]);"));
  assert.notEqual(rebound["FLEET_LAB_PATTERNS binding"], PINNED["FLEET_LAB_PATTERNS binding"]);
});

test("#914: a lane:ceo PATH row converts to the one-shot order; a DECISION row keeps the gate's order, and the row's body is the only difference", () => {
  const path = withRowBody(PLAIN_BODY)[0] as typeof GATE_ORDER & BriefedOrder;
  assert.equal(path.session, "engineers", "a path row is converted");
  assert.equal(path.cause, CEO_ONE_SHOT_SPAWN_CAUSES[0]);
  assert.equal(path.briefRole, "ceo");
  for (const body of [DECISION_BODY, NO_REGION_BODY]) {
    assertDecisionRowKeepsGateOrder(body);
  }
});

function assertDecisionRowKeepsGateOrder(body: string) {
  const kept = withRowBody(body)[0];
  assert.equal(kept.session, "ceo", "a decision row keeps the gate's session, so the standing seat reads it");
  assert.equal(kept.cause, "ready-row-unclaimed");
}

test("#914: the filter fails closed: no row reader, no row, or a row that cannot be read keeps the gate's order; with the flag OFF the SAME array comes back", () => {
  const base = { enabled: () => true, rowOf: () => ROW, rootFiles: ROOT_FILES };
  assert.equal(withCeoOneShot([GATE_ORDER], base)[0].session, "ceo", "no reader");
  assert.equal(withCeoOneShot([GATE_ORDER], { ...base, readRow: () => ({ body: PLAIN_BODY }), rowOf: () => null })[0].session, "ceo", "no row");
  const unread = withCeoOneShot([GATE_ORDER], { ...base, readRow: () => { throw new Error("gh: could not resolve"); } });
  assert.equal(unread[0].session, "ceo", "a row that cannot be read is not guessed a path");
  const off = [GATE_ORDER];
  assert.equal(withCeoOneShot(off, { ...base, enabled: () => false, readRow: () => ({ body: PLAIN_BODY }) }), off, "flag OFF: the very array");
});

test("#914: the ceo and the orchestrator build their orders from ONE factory; a fixture copy of the duplicate body fails the check", () => {
  const orchestrator = readFileSync(new URL("./orchestrator-one-shot.ts", import.meta.url), "utf8");
  const ceo = readFileSync(new URL("./ceo-one-shot.ts", import.meta.url), "utf8");
  assert.ok(isBuiltFromFactory(orchestrator), "orchestrator-one-shot.ts builds its lane from oneShotFactory and writes no order of its own");
  assert.ok(ceo.includes("export function oneShotFactory("), "the factory is defined in ceo-one-shot.ts");
  assert.equal(ceo.split('session: "engineers"').length - 1, 1, "the order literal is written once, in the factory");
  const duplicate = 'export function withOrchestratorOneShot(orders) { return orders.map((order) => ({ ...order, session: "engineers", cause: ONE_SHOT_SPAWN_CAUSES[0] })); }';
  assert.equal(isBuiltFromFactory(duplicate), false, "a fixture copy of the duplicate body fails the check");
  assert.equal(isBuiltFromFactory(orchestrator + "\n" + duplicate), false, "and a copy appended to the real module fails it too");
});
