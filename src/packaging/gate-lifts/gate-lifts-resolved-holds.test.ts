// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- importing `work-gate.ts` reaches `defaultRun`, and this file never lets it run: the tick reads the wait's referent from the fake code host's world and is handed a fake `release`, and the one test that runs `pr-hold.ts` (a CLI, so a process) runs its entry here over a `gh` answered in this process.
/**
 * `src/holds/wait-condition.ts`'s `liftableHolds` and `src/work-gate/org-health.ts`'s `liftResolvedHolds`, #3364: THE GATE LIFTS A HOLD WHOSE `Waiting-for: merged|closed` IS TRUE, instead of
 * waking a busy session to remove one label.
 *
 * THE INCIDENT (retro 2026-10-04): on 2026-10-03 `staleWaitOrders` woke a session eight times to remove one `hold:*` label from a pull request whose blocker had closed, and the
 * hold came off 6 min 32 s to 21 min 12 s later, because the setter was `working` and the order was deferred tick after tick. The positive control below is that shape: `hold:ceo`,
 * `Waiting-for: closed #3220`, #3220 closed.
 *
 * WHAT THE GATE MUST NOT DO is most of the file: an absence of a reading is never "true", an `answer:*` label's removal IS the answer, and `blocked` has no referent. Every one of
 * those is a case that must NOT lift, beside a positive control that DOES, so the negatives are not all passing because nothing ever lifts.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { answeringProgramsSync, standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { scriptSays } from "../../lib/stand-ins/script-answered.test.support.ts";
import { main as prHold } from "../../pulls/pr-hold.ts";
import { WAIT_FIELDS, WAIT_MARKER, waitItemOf, staleWaits, liftableHolds } from "../../holds/wait-condition.ts";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { withPrOwners } from "../../work-gate/pr-owners.ts";
import { staleWaitOrders, waitTickFacts, orgHealthNow } from "../../work-gate/org-health.ts";
import { liftResolvedHolds } from "../../work-gate/org-health.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { byText } from "../../lib/text/by-text.ts";
import type { Fact, HeldPr, HoldRelease, LiftOptions, NegativeCase, ReleaseState, TickOrder } from "./gate-lifts-resolved-holds.types.ts";

after(standInForFile(({ file }) => (file === "ps" ? { stdout: "" } : undefined)));
afterEach(() => forgetActivation());

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-10-03T16:00:00Z");
const ISO = (ms: number) => new Date(ms).toISOString();

const resolved = (state: "closed" | "merged"): Fact => ({ state, labels: [], resolvedAt: NOW - HOUR_MS, changedAt: NOW - HOUR_MS });
const OPEN: Fact = { state: "open", labels: [], resolvedAt: null, changedAt: NOW - HOUR_MS };

const marker = (lines: string) => ({ author: { login: "a11ign-ai-workers" }, createdAt: ISO(NOW - 3 * HOUR_MS), body: `${WAIT_MARKER}\nHeld by \`ceo\`.\n${lines}` });

function assertRearmOnlyWhereMarked(after: ReleaseState): void {
  const stale = ["3155", "3156"].flatMap((n) => staleOf(heldPr(["hold:ceo"], ["closed #3220"], { number: Number(n) }), { "#3220": resolved("closed") }));
  assert.equal(stale.length, 2);
  const remaining = liftResolvedHolds(stale, { now: NOW, log: () => {} });
  assert.deepEqual(remaining, [], `both released; calls: ${after.calls.join(" | ")}`);
  assert.deepEqual(after.prs["3155"], { labels: [], armed: true }, "the PR that carried rearm-on-release is re-armed and the marker is spent");
  assert.deepEqual(after.prs["3156"], { labels: [], armed: false }, "the PR that did not is left unarmed: putting auto-merge on it would arm something nobody armed");
}

/**
 * A pull request held by `labels`, declaring `waits` in its hold marker (or none).
 * @param labels the hold labels the pull request carries
 * @param waits the `Waiting-for` lines its hold marker declares, empty for none
 * @param extra fields merged over the pull request, such as its repo key
 */
function heldPr(labels: string[], waits: string[], extra: Record<string, unknown> = {}) {
  return { number: 3155, labels: labels.map((name) => ({ name })), body: "", comments: waits.length > 0 ? [marker(waits.map((w) => `Waiting-for: ${w}`).join("\n"))] : [],
    updatedAt: ISO(NOW - 2 * HOUR_MS), ...extra };
}

/**
 * The gate's lift over `raw`, with a release that records who it was asked to release and answers `ok`.
 * @param raw the pull request or row as the code host reads it
 * @param facts the referenced items, keyed by their `#number`
 * @param options which kind of item `raw` is, and the answer the release gives
 * @param options.kind `pr` for a pull request, `row` for a board row
 * @param options.ok what the release answers; `false` makes it fail
 */
function lift(raw: Record<string, unknown>, facts: Record<string, Fact>, { kind = "pr", ok = true }: LiftOptions = {}) {
  const asked: [number, string][] = [];
  const said: string[] = [];
  const remaining = liftResolvedHolds(staleOf(raw, facts, kind), { now: NOW, release: (n: number, s: string) => { asked.push([n, s]); return ok; }, log: (line: string) => { said.push(line); } });
  return { asked, said, remaining };
}

/**
 * What the gate would find stale for `raw`, with `facts` as the referenced items.
 * @param raw the pull request or row to read its waits from
 * @param facts the referenced items, keyed by their `#number`
 * @param kind whether `raw` is a pull request or a row
 */
function staleOf(raw: Record<string, unknown>, facts: Record<string, Fact>, kind: "pr" | "row" = "pr") {
  const item = waitItemOf(raw, kind);
  return staleWaits({ items: [item], facts: { items: facts }, now: NOW });
}

const VERDICT: Record<string, [verdict: "gate lifts" | "a session lifts", reason: string]> = {
  "hold:*": ["gate lifts", "removing the label IS the whole remedy once the declared merged/closed condition is true, and `pr-hold.ts --release` re-arms what the hold disarmed"],
  "answer:*": ["a session lifts", "removing the label IS the answer: the session it is addressed to must give it, whatever the condition says"],
  "blocked": ["a session lifts", "`blocked` has no referent, so only a human can say what would clear it; a condition beside it does not make the gate's reading the human's"],
  "parked": ["a session lifts", "`parked` is a row's label and the gate only ever releases a pull request's hold; a true condition on a parked row is `unpark-satisfied`'s to act on, not `pr-hold.ts`'s"],
};

test("every wait field kind that does not clear itself has a verdict and a reason, and a kind added without one is red", () => {
  const needing = WAIT_FIELDS.filter((f) => !f.selfClears).map((f) => f.kind).toSorted(byText);
  assert.ok(needing.length >= 3, "the population is not empty, so the loop below runs");
  assert.deepEqual(Object.keys(VERDICT).toSorted(byText), needing, "add a verdict and a reason to VERDICT for the new kind");
  for (const kind of needing) {
    assert.ok(["gate lifts", "a session lifts"].includes(VERDICT[kind][0]), kind);
    assert.ok(VERDICT[kind][1].length > 20, `${kind} states why`);
  }
  assert.deepEqual(needing.filter((k) => VERDICT[k][0] === "gate lifts"), ["hold:*"], "exactly one kind is lifted by the gate");
});

for (const kind of Object.keys(VERDICT)) {
  test(`the verdict for \`${kind}\` is what the gate DOES on a pull request whose condition is true`, () => {
    const label = kind === "hold:*" ? "hold:ceo" : (kind === "blocked" || kind === "parked" ? kind : "answer:ceo");
    const { asked, remaining } = lift(heldPr([label], ["merged #3278"]), { "#3278": resolved("merged") });
    assert.equal(asked.length > 0, VERDICT[kind][0] === "gate lifts", `${label}: ${VERDICT[kind][1]}`);
    assert.equal(remaining.length, VERDICT[kind][0] === "gate lifts" ? 0 : 1, "what the gate does not lift is still ordered to a session");
  });
}

test("POSITIVE CONTROL, THE INCIDENT: hold:ceo + `Waiting-for: closed #3220` with #3220 closed is released BY THE GATE, once, for the session whose label it is", () => {
  const { asked, said, remaining } = lift(heldPr(["hold:ceo"], ["closed #3220"]), { "#3220": resolved("closed") });
  assert.deepEqual(asked, [[3155, "ceo"]]);
  assert.deepEqual(remaining, [], "nothing is left to order a session");
  assert.match(said.join(""), /DID lift-hold pr-3155 \(ceo\)/);
});

test("`merged` and `closed` both lift; every holder of a multiply held pull request is released", () => {
  assert.deepEqual(lift(heldPr(["hold:ceo"], ["merged #3278"]), { "#3278": resolved("merged") }).asked, [[3155, "ceo"]]);
  const two = lift(heldPr(["hold:ceo", "hold:orchestrator"], ["closed #3220"]), { "#3220": resolved("closed") });
  assert.deepEqual(two.asked, [[3155, "ceo"], [3155, "orchestrator"]]);
  assert.deepEqual(two.remaining, []);
});

test("a release that FAILS leaves the stale wait ordered to its setter, and says nothing was lifted", () => {
  const failed = lift(heldPr(["hold:ceo"], ["closed #3220"]), { "#3220": resolved("closed") }, { ok: false });
  assert.equal(failed.remaining.length, 1);
  assert.equal(failed.remaining[0].setter, "ceo");
  assert.equal(failed.said.join(""), "", "no DID line for a lift that did not happen");
});

const NEGATIVES: NegativeCase[] = [
  { name: "no Waiting-for: line at all", raw: heldPr(["hold:ceo"], []), facts: {} },
  { name: "`Waiting-for: manual`", raw: heldPr(["hold:ceo"], ["manual"]), facts: {} },
  { name: "a referent absent from the facts (unreadable)", raw: heldPr(["hold:ceo"], ["closed #404"]), facts: { "#3220": resolved("closed") } },
  { name: "a referent still open", raw: heldPr(["hold:ceo"], ["closed #3220"]), facts: { "#3220": OPEN } },
  { name: "`merged` on a referent that closed UNMERGED", raw: heldPr(["hold:ceo"], ["merged #3220"]), facts: { "#3220": resolved("closed") } },
  { name: "a line outside the grammar", raw: heldPr(["hold:ceo"], ["soon"]), facts: {} },
  { name: "an `answer:*` label whose condition is true", raw: heldPr(["answer:ceo"], ["closed #3220"]), facts: { "#3220": resolved("closed") } },
  { name: "a `blocked` label whose condition is true", raw: heldPr(["blocked"], ["closed #3220"]), facts: { "#3220": resolved("closed") } },
  { name: "a hold beside an `answer:*` (the answer is not the gate's to give)", raw: heldPr(["hold:ceo", "answer:ceo"], ["closed #3220"]), facts: { "#3220": resolved("closed") } },
  { name: "one true wait and one still open (the hold may be waiting for that one)", raw: heldPr(["hold:ceo"], ["closed #3220", "closed #3221"]), facts: { "#3220": resolved("closed"), "#3221": OPEN } },
  { name: "a label condition, which is not a merged/closed one", raw: heldPr(["hold:ceo"], ["unlabelled needs:chairman #7"]), facts: { "#7": OPEN } },
  { name: "a ROW carrying hold:* (`pr-hold.ts` releases pull requests)", raw: heldPr(["hold:ceo"], ["closed #3220"]), facts: { "#3220": resolved("closed") }, kind: "row" },
  { name: "a pull request of a repository the project does NOT declare (`pr-hold.ts` refuses its key, #3479)", raw: heldPr(["hold:ceo"], ["closed #3220"], { repoKey: "other/repo" }), facts: { "#3220": resolved("closed") } },
];

for (const { name, raw, facts, kind } of NEGATIVES) {
  test(`NEGATIVE CONTROL, no lift: ${name}`, () => {
    const stale = staleOf(raw, facts, kind);
    const { asked } = lift(raw, facts, { kind });
    assert.deepEqual(asked, [], "the gate released nothing");
    assert.deepEqual(liftableHolds(stale, NOW).lifts, []);
    assert.equal(liftableHolds(stale, NOW).remaining.length, stale.length, "every stale wait there is still goes to a session, exactly as before");
  });
}

/** The release's own child, `node pr-hold.ts`, run here over a `gh` that answers from `state`. */
const holdPrograms = (state: ReleaseState): StandIn => ({ file, args }) => {
  if (file === "gh") return fakeGh(state, args);
  return file === "node" && args[0].endsWith("pr-hold-cli.ts") ? scriptSays(args, prHold) : undefined;
};

/**
 * A `gh` asked `commandArguments`: answered from `state`, and its changes written back to it.
 * @param state the fake release world, answered from and written back to
 * @param commandArguments the arguments the `gh` was called with
 */
function fakeGh(state: ReleaseState, commandArguments: string[]) {
  const number = commandArguments.find((argument) => /^\d+$/.test(argument))!;
  state.calls.push(commandArguments.join(" "));
  const pr = state.prs[number]!;
  if (commandArguments[0] === "pr" && commandArguments[1] === "view") return { stdout: viewOf(pr, commandArguments[commandArguments.indexOf("--json") + 1]) };
  const changed = changedBy(pr, commandArguments);
  if (changed === null) return { status: 1, stderr: `fake gh: unexpected ${commandArguments.join(" ")}` };
  Object.assign(state.prs, { [number]: changed });
  return {};
}

const viewOf = (pr: HeldPr, json: string) =>
  JSON.stringify(json === "labels" ? { labels: pr.labels.map((name) => ({ name })) } : { autoMergeRequest: pr.armed ? { enabledAt: "now" } : null, state: "OPEN" });

/**
 * `pr` after the edit or merge that `commandArguments` ask for, or `null` for a call this `gh` does not know.
 * @param pr the pull request before the call
 * @param commandArguments the arguments the `gh` was called with
 */
function changedBy(pr: HeldPr, commandArguments: string[]): HeldPr | null {
  if (commandArguments[0] !== "pr") return null;
  if (commandArguments[1] === "edit") return { ...pr, labels: relabelled(pr.labels, commandArguments) };
  return commandArguments[1] === "merge" ? armedBy(pr, commandArguments) : null;
}

function armedBy(pr: HeldPr, commandArguments: string[]): HeldPr | null {
  if (commandArguments.includes("--auto")) return { ...pr, armed: true };
  return commandArguments.includes("--disable-auto") ? { ...pr, armed: false } : null;
}

function relabelled(labels: string[], commandArguments: string[]): string[] {
  const flag = (name: string) => (commandArguments.includes(name) ? commandArguments[commandArguments.indexOf(name) + 1] : undefined);
  const added = flag("--add-label");
  const kept = labels.filter((label) => label !== flag("--remove-label"));
  return added === undefined ? kept : [...kept, added];
}


test("THROUGH THE HOLD MODULE'S RELEASE: a pull request that carried `rearm-on-release` is re-armed in the same act, and one that did not is left unarmed", () => {
  const state: ReleaseState = { calls: [], prs: { 3155: { labels: ["hold:ceo", "rearm-on-release"], armed: false }, 3156: { labels: ["hold:ceo"], armed: false } } };
  answeringProgramsSync(holdPrograms(state), () => assertRearmOnlyWhereMarked(state));
});

/**
 * The tick over a code host whose world holds the one item the hold waits for: row #3220, closed an hour ago (`state` of the wait's referent is the world's, not a GitHub answer). Every other
 * referent is one the world does not hold, so its read is refused, as the old `run` refused any path but #3220's.
 * A project that declares `teamAccess` would otherwise make a live `gh api` read, and this file's `gh` is a fake.
 * @param prRaw the pull request as the code host reads it, with its hold marker
 * @param release the release that lifts a hold, answering whether it did
 */
function tick(prRaw: Record<string, unknown>, release: HoldRelease) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(3220, { number: 3220, title: "the blocker", body: "", state: "CLOSED", labels: [], createdAt: ISO(NOW - 2 * HOUR_MS), closedAt: ISO(NOW - HOUR_MS), comments: [], blockedBy: [], onBoard: false, boardStatus: null });
  substituteCodeHost(host);
  const rows = [{ number: 11, labels: [{ name: "in-progress" }, { name: "session:worker-11" }] }];
  const prs = withPrOwners([prRaw] as never, rows as never, { stampOf: () => null });
  const decideArguments = { prs, required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: [], primaryDrift: null, claimRefusals: [] };
  const decided = decide({ prs, readyRows: [], openRows: rows } as never);
  const orders = orgHealthNow({ prsRead: [prRaw], readyRead: [], openRowsRead: [], decideArgs: decideArguments, decided } as never,
    { now: NOW, lastMergedAt: () => NOW - HOUR_MS, log: () => {}, readCaptures: (() => undefined) as never,
      readWaits: waitTickFacts as never, release: release as never,
      teamAccess: () => undefined });
  return orders as TickOrder[];
}

test("a gate-lifted hold is no longer ordered to its setter: not this tick, and not the next, when the label is gone", () => {
  const asked: [number, string][] = [];
  const release = (n: number, s: string) => { asked.push([n, s]); return true; };
  const held = heldPr(["hold:ceo"], ["closed #3220"]);
  const first = tick(held, release);
  assert.deepEqual(asked, [[3155, "ceo"]], "the gate lifted it");
  assert.deepEqual(first.filter((o) => o.subject.startsWith("stale-wait")), [], "and no order wakes the setter to do it again");
  const second = tick({ ...held, labels: [] }, release);
  assert.equal(asked.length, 1, "the next tick finds no hold to lift");
  assert.deepEqual(second.filter((o) => o.subject.startsWith("stale-wait")), []);
  assert.deepEqual(staleOf({ ...held, labels: [] }, { "#3220": resolved("closed") }), [], "the stale-wait detector itself reads the lifted hold as nothing");
});

test("CONTROL for the tick above: when the release fails, the same tick still orders the setter, so the empty order set is the lift's doing", () => {
  const orders = tick(heldPr(["hold:ceo"], ["closed #3220"]), () => false);
  assert.deepEqual(orders.filter((o) => o.subject === "stale-wait-3155").map((o) => o.session), ["ceo"]);
  const stale = staleOf(heldPr(["hold:ceo"], ["closed #3220"]), { "#3220": resolved("closed") });
  assert.equal(staleWaitOrders(stale).length, 1);
});
