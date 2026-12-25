import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, test } from "node:test";
import { ANSWER_PREFIX, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { readClaim } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { ClaimFacts } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { TRACKER } from "../ticket-port/github-adapter.ts";
import { BLOCKED_TOLD_FILE, DEFAULT_ANSWERER, applyBlocked, blockedToTell, parseDeclaration, resolveBlockedRow, tellBlocked } from "../agents/worker-state.ts";
import type { Declaration, RowFact } from "../agents/worker-state.ts";
import { forgetActivation } from "../plugins/active.ts";
import { CLAIM_LABEL, MIN, NO_RUN, STANDING, T0, TRACKERS, blockedOn, byNumber, fakeWriter, opsOf, refusalNamed, resolve, scratch, writableHost } from "./worker-state.test.support.ts";
import type { EdgeAttempt } from "./index.types.ts";
import type { BlockerWriter } from "../ticket-port/port.types.ts";

afterEach(() => forgetActivation());

test("a failed send is retried next tick and named, not recorded as told; only worker sessions are told", () => {
  const directory = scratch("told-failed");
  try {
    assertFailedSendRetried(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertFailedSendRetried(directory: string): void {
  const path = `${directory}/${BLOCKED_TOLD_FILE}`;
  const report: string[] = [];
  let attempts = 0;
  const flaky = () => { if (++attempts === 1) throw new Error("herdr: no such pane"); };
  const roster = [...STANDING, { label: "worker-4202", status: "blocked" }, { label: "reviewer-9", status: "blocked" }];
  const first = tellBlocked({ roster, path, send: flaky, report: (line) => { report.push(line); } });
  assert.deepEqual(first.sent, []);
  assert.match(report.join("\n"), /worker-4202: the declare-or-decide instruction could not be sent/);
  assert.deepEqual(first.untold.toSorted((a, b) => Number(a > b) - Number(a < b)), ["reviewer-9", "worker-4202"], "both are still reported as blocked: nobody was told");
  const second = tellBlocked({ roster, path, send: flaky, report: (line) => { report.push(line); } });
  assert.deepEqual(second.sent, ["worker-4202"], "retried, and told");
  assert.deepEqual(second.untold, ["reviewer-9"], "a reviewer is not a worker: it is reported as before, never sent a worker's instruction");
  assert.equal(attempts, 2);
}

test("`blockedToTell` is pure: who is due and who is remembered, both from the listing and the memory", () => {
  const roster = [{ label: "worker-1", status: "blocked" }, { label: "worker-2", status: "blocked" }, { label: "worker-3", status: "idle" }, { label: "ceo", status: "blocked" }];
  assert.deepEqual(blockedToTell(roster, ["worker-2", "worker-3"]), { send: ["worker-1"], told: ["worker-2"] });
  assert.deepEqual(blockedToTell(roster, []), { send: ["worker-1", "worker-2"], told: [] });
});

const BOTH: Record<string, RowFact> = {
  "a11ign/a11ign": { state: "CLOSED", labels: [] },
  "a11ign/agent-org": { state: "OPEN", labels: [CLAIM_LABEL, "in-progress"] },
};

test("a bare number that is a row in two trackers is read from the CLAIM: the one carrying this session's label, never the first tracker's", () => {
  const result = resolve("460", BOTH);
  assert.ok("declaration" in result, JSON.stringify(result));
  assert.equal(result.declaration.repo, "a11ign/agent-org");
  assert.equal(result.declaration.rowKey, undefined, "the typed key is resolved away, so the file holds the repository and not the spelling");
});

test("POSITIVE CONTROL: the version this replaces wrote the first tracker's row, closed, which is the row the product-manager was woken on", () => {
  const first = writableHost(TRACKERS[0].repo);
  applyBlocked(blockedOn("460"), { gh: NO_RUN, tracker: TRACKERS[0].repo, answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]) });
  assert.ok(first.asked.some(({ repo }) => repo === "a11ign/a11ign"), "the old call targeted a11ign/a11ign#460");
  const second = writableHost("a11ign/agent-org");
  const result = resolve("460", BOTH);
  assert.ok("declaration" in result);
  applyBlocked(result.declaration, { gh: NO_RUN, tracker: result.declaration.repo as string, answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]) });
  assert.ok(second.asked.length === 3 && second.asked.every(({ repo }) => repo === "a11ign/agent-org"), JSON.stringify(second.asked));
  assert.deepEqual(first.world.rows.get(460)!.labels, [`${ANSWER_PREFIX}${DEFAULT_ANSWERER}`], "and the row it labelled is the first tracker's");
});

test("a bare number in two trackers with NEITHER carrying the claim label is REFUSED, naming both (twin: the keyed spelling resolves)", () => {
  const unclaimed = { ...BOTH, "a11ign/agent-org": { state: "OPEN" as const, labels: [] } };
  const refusal = refusalNamed(resolve("460", unclaimed));
  assert.equal(refusal?.refused, "ambiguous-row");
  assert.ok(refusal?.why.includes("a11ign/a11ign#460") && refusal.why.includes("agent-org#460"), refusal?.why);
  const keyed = resolve("agent-org#460", unclaimed);
  assert.ok("declaration" in keyed && keyed.declaration.repo === "a11ign/agent-org");
  const byRepository = resolve("a11ign/agent-org#460", unclaimed);
  assert.ok("declaration" in byRepository && byRepository.declaration.repo === "a11ign/agent-org","a tracker is also named by its owner/name, which is how the first one is spelt");
});

test("a keyed reference names its tracker, and an undeclared key is REFUSED by name, listing the declared ones", () => {
  const refusal = refusalNamed(resolve("lab#460", BOTH));
  assert.equal(refusal?.refused, "unknown-tracker");
  assert.ok(refusal?.why.includes("agent-org") && refusal.why.includes("a11ign/a11ign"), refusal?.why);
});

test("`blocked` on a CLOSED row is REFUSED, naming the state and the reopening (twin: the same row open is accepted)", () => {
  const closedKeyed = refusalNamed(resolve("a11ign/a11ign#460", BOTH));
  assert.equal(closedKeyed?.refused, "row-closed");
  assert.ok(closedKeyed?.why.includes("CLOSED") && closedKeyed.why.includes("gh issue reopen 460 --repo a11ign/a11ign"), closedKeyed?.why);
  const onlyClosed = refusalNamed(resolve("460", { "a11ign/a11ign": { state: "CLOSED", labels: [] } }));
  assert.equal(onlyClosed?.refused, "row-closed", "the one row of that number is closed, so a bare number does not label it either");
  const open = resolve("460", { "a11ign/a11ign": { state: "OPEN", labels: [] } });
  assert.ok("declaration" in open && open.declaration.repo === "a11ign/a11ign", "an open row in the one tracker that has it is accepted");
});

const ON_OPEN: Record<string, RowFact> = {
  "a11ign/agent-org#12": { state: "OPEN", labels: [] },
  "a11ign/agent-org#7": { state: "OPEN", labels: [] },
};

const waitingOn = (on: string): Declaration => {
  const parsed = parseDeclaration(["blocked", "12", "waiting", "on", "the", "decision"], { session: "worker-agent-org-12", now: T0, on });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
};

const resolveOn = (on: string, table: Record<string, RowFact>) =>
  resolveBlockedRow(waitingOn(on), { trackers: TRACKERS, look: byNumber(table), sessionLabel: `${SESSION_PREFIX}worker-agent-org-12` });

/** A port writer fixture that records each edge it is asked for in `attempts`, then throws as GitHub refusing the write does. */
const refusingWriter = (attempts: EdgeAttempt[]): BlockerWriter => ({
  addBlocker(ref, blocker) {
    attempts.push({ ref, blocker });
    throw Object.assign(new Error("HTTP 422"), { stderr: "HTTP 422: Validation Failed\n" });
  },
});

/** The edge `blocked 12 --on 7` names in `a11ign/agent-org`, which is what the port is asked to write. */
const WRITTEN_EDGE = { ref: { tracker: TRACKER, scope: "a11ign/agent-org", id: 12 }, blocker: { tracker: TRACKER, scope: "a11ign/agent-org", id: 7 } };

test("POSITIVE CONTROL: `blocked 12 --on 7` with 7 open writes the native edge and posts the reason, and makes NO label call", () => {
  const { asked } = writableHost("a11ign/agent-org");
  const edges: EdgeAttempt[] = [];
  const result = resolveOn("7", ON_OPEN);
  assert.ok("declaration" in result, JSON.stringify(result));
  assert.equal(result.declaration.onRepo, "a11ign/agent-org", "the row it waits on is resolved, and its repository is kept");
  const { lines, declaration } = applyBlocked(result.declaration, { gh: NO_RUN, tracker: result.declaration.repo as string, answerPrefix: ANSWER_PREFIX, writer: fakeWriter(edges) });
  assert.deepEqual(edges, [WRITTEN_EDGE], "the native edge is written through the port: 12 is blocked by 7, each in the repository it is in");
  assert.deepEqual(opsOf(asked), ["commentOnIssue"], "the reason is the only write asked of the code host: the edge is the port's write, and worker-state.ts names no edge call");
  const body = String(asked[0].body);
  assert.ok(body.includes("the decision") && body.includes("a11ign/agent-org#7"), "the comment is the reason, and names what it waits on");
  assert.deepEqual(asked.filter(({ op }) => op !== "commentOnIssue"), [], "NO label call: nobody is owed an answer when the edge is the answer");
  assert.equal(declaration.to, undefined, "nothing on disk owes an answer");
  assert.equal(declaration.on, 7);
  assert.match(lines.join("\n"), /native edge, no label/);
});

test("NEGATIVE CONTROL: `blocked 12` with NO `--on` keeps the label and the comment, with the writes pinned as the requests they are", () => {
  const { asked, world } = writableHost("a11ign/agent-org");
  const parsed = parseDeclaration(["blocked", "12", "which", "label", "is", "it?"], { session: "worker-agent-org-12", now: T0 });
  assert.ok("declaration" in parsed);
  const resolved = resolveBlockedRow(parsed.declaration, { trackers: TRACKERS, look: byNumber(ON_OPEN), sessionLabel: `${SESSION_PREFIX}worker-agent-org-12` });
  assert.ok("declaration" in resolved, JSON.stringify(resolved));
  const edges: EdgeAttempt[] = [];
  const { declaration } = applyBlocked(resolved.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter(edges) });
  const label = `${ANSWER_PREFIX}${DEFAULT_ANSWERER}`;
  const body = `BLOCKED (\`worker-agent-org-12\`, declared with \`worker:state\`): which label is it?\n\nOwed by \`${DEFAULT_ANSWERER}\`; the row carries \`${label}\`.`;
  assert.deepEqual(asked, [
    { op: "ensureTriageLabel", repo: "a11ign/agent-org", label, description: "a session owes this row an answer" },
    { op: "addLabelToRowIn", repo: "a11ign/agent-org", number: 12, label },
    { op: "commentOnIssue", repo: "a11ign/agent-org", issue: "12", body },
  ], "the label is created, applied, and the reason posted, with the requests pinned as literals (the argument lists they become are the plugin's tests')");
  assert.deepEqual([world.rows.get(12)!.labels, world.rows.get(12)!.comments.map((comment) => comment.body)], [[label], [body]], "and they landed on the row");
  assert.deepEqual(edges, [], "and no edge is written: without `--on` the port is never asked");
  assert.equal(declaration.to, DEFAULT_ANSWERER);
  assert.equal(declaration.on, undefined);
});

test("NEGATIVE CONTROL: `--on` of a CLOSED row is REFUSED by name, and nothing is labelled (twin: the same row open is accepted)", () => {
  const refusal = refusalNamed(resolveOn("7", { ...ON_OPEN, "a11ign/agent-org#7": { state: "CLOSED", labels: [] } }));
  assert.equal(refusal?.refused, "on-closed");
  assert.ok(refusal?.why.includes("CLOSED") && refusal.why.includes("no `blockedBy` edge is written"), refusal?.why);
  assert.ok("declaration" in resolveOn("7", ON_OPEN), "twin: the open row is accepted");
});

test("NEGATIVE CONTROL: `blocked 12 --on 12` is REFUSED as the row itself, and nothing is labelled (twin: `--on 7` is accepted)", () => {
  assert.equal(refusalNamed(resolveOn("12", ON_OPEN))?.refused, "on-self");
  assert.ok("declaration" in resolveOn("7", ON_OPEN));
});

test("NEGATIVE CONTROL: a failed edge write FALLS BACK to the label, so the worker is never blocked with nobody told (twin: the edge that succeeds labels nothing)", () => {
  const label = `${ANSWER_PREFIX}${DEFAULT_ANSWERER}`;
  const result = resolveOn("7", ON_OPEN);
  assert.ok("declaration" in result);
  const refused = writableHost("a11ign/agent-org");
  const refusedAttempts: EdgeAttempt[] = [];
  const edgeRefused = applyBlocked(result.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: refusingWriter(refusedAttempts) });
  assert.deepEqual(refusedAttempts, [WRITTEN_EDGE], "the edge was attempted, once, and refused");
  assert.deepEqual(refused.world.rows.get(12)!.labels, [label], "the label is applied after the edge is refused");
  assert.equal(edgeRefused.declaration.to, DEFAULT_ANSWERER, "the declaration on disk is the labelled one, owed by the default answerer");
  assert.equal(edgeRefused.declaration.on, undefined, "and it carries no edge the gate would read as a block nobody answers");
  assert.match(edgeRefused.lines.join("\n"), /could not write the blockedBy edge on #7 of a11ign\/agent-org .*labelled instead/);

  const edgeOk = writableHost("a11ign/agent-org");
  const okEdges: EdgeAttempt[] = [];
  const ok = applyBlocked(result.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter(okEdges) });
  assert.deepEqual(edgeOk.world.rows.get(12)!.labels, [], "twin: when the edge is written, no label is applied");
  assert.deepEqual(okEdges, [WRITTEN_EDGE], "twin: and the edge is the one written");
  assert.equal(ok.declaration.on, 7);
});

test("NEGATIVE CONTROL: the gate reads a holder BLOCKED by `--on` the way the shipped decider does: released when nothing is built, HOLDING while it has dirty files or unpushed commits (twin: the same claim with no edge is read by the clock)", () => {
  const claim = (work: ReturnType<ClaimFacts["work"]>, blockedBy: number[]): ClaimFacts => ({
    row: 12, session: "worker-agent-org-12", claimedAt: T0, branch: "agent/x", worktree: "/w", comment: null, commit: () => null, push: () => null,
    file: () => null, work: () => work, openPrs: 0, mergedPr: null, waiting: null, blockedBy,
  });
  const context = { now: T0 + 60 * MIN, restartAt: null, agents: null, nudge: null, goneSince: null, idleSince: null };
  const clean = { state: "none" as const, dirty: 0, unpushed: 0 };
  const dirty = { state: "at-risk" as const, dirty: 2, unpushed: 1 };

  const released = readClaim(claim(clean, [7]), context);
  assert.ok(released.kind === "release" && released.why === "blocked", JSON.stringify(released));
  assert.deepEqual(released.kind === "release" ? released.edges : null, [7], "the edge is the reason, and it is the one written");
  assert.equal(readClaim(claim(dirty, [7]), context).kind, "holding", "a dirty holder is HELD, not released by the edge");
  const plain = readClaim(claim(clean, []), context);
  assert.ok(!(plain.kind === "release" && plain.why === "blocked"), `twin: with no edge the same clean claim is not read as blocked (${JSON.stringify(plain)})`);
});

test("`--on` names a row by its tracker key, and an undeclared key is REFUSED by name, as the held row is", () => {
  const keyed = resolveOn("agent-org#7", ON_OPEN);
  assert.ok("declaration" in keyed && keyed.declaration.onRepo === "a11ign/agent-org");
  const undeclared = refusalNamed(resolveOn("lab#7", ON_OPEN));
  assert.equal(undeclared?.refused, "unknown-tracker");
});
