// no-token: gh -- no `gh`, `git` or `herdr` is run; the rows, pull requests, listing and clock are fixtures, the rows `blocked` writes are the fake code host's, and the only files written are in temporary directories (a11ign/agent-org#460)
// #460: A WORKER'S TURN ENDS WITH A DECLARED STATE, AND AN IDLE WORKER WITHOUT A FRESH ONE IS STALLED.
//
// `atomaut worker:state <state>` is the one command; the gate reads what it wrote with no model. Four things are shown here, each beside its twin:
//   1. the command: four states accepted with their arguments, every malformed call refused BY NAME with nothing written;
//   2. the excuse: an idle worker with a fresh declaration whose condition still holds is NOT nudged, and the same declaration once the condition has
//      gone (the checks finished, the pull request merged, the label removed) IS, as is no declaration and one older than the worker's last turn;
//   3. `blocked` APPLIES the label itself, and the excuse ends when the label comes off;
//   4. a session herdr reports `blocked` is told to declare or decide ONCE per stall, and a second tick sends nothing.
// A "not nudged" with no nudged twin proves nothing, so every one has a twin; the mutations, both directions, are in the pull request.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { claimStallTick } from "./work-gate/claim-stall-tick.ts";
import { StallMemory } from "./claim-stall/stall-memory.test.support.ts";
import { ANSWER_PREFIX, SESSION_PREFIX } from "./project-vocabulary.ts";
import { COMMANDS } from "./commands.ts";
import type { ItemRef } from "./ticket-port/port.ts";
import {
  BLOCKED_TOLD_FILE, DECLARED_STATES, DEFAULT_ANSWERER, WORKER_STATE_DIR, applyBlocked,
  blockedInstruction, blockedToTell, declarationReading, lastDeliveredTo, parseDeclaration,
  readDeclarations, resolveBlockedRow, rulingOn, splitArgs, tellBlocked, writeDeclaration,
  type Declaration,
} from "./worker-state.ts";
import { MANAGER_SEATS } from "./decided-by.ts";
import { forgetActivation } from "./plugins/active.ts";
import {
  BOTH, MIN, NO_RUN, ON_OPEN, OWN_AT, REASON, RULED_AT, SESSION_460, STANDING, T0, TRACKERS,
  WRITTEN_EDGE, blockedComment, blockedDeclaration, blockedOn, byNumber, claimed, cleanup, ctx,
  decl, dirOf, fakeWriter, noGit, nudgedAt, opsOf, parse, prOf, redeclare, refusalNamed,
  refusalOf, resolve, resolveOn, row460, rowOf, runMain, scratch, seatComment, stoppedMinutes,
  tickAt, writableHost,
} from "./worker-state.test.support.ts";
import type { Order, World } from "./worker-state.test.support.ts";

afterEach(() => forgetActivation());

// --- 1. the command

test("the four states are exactly waiting-ci, waiting-review, done and blocked", () => {
  assert.deepEqual([...DECLARED_STATES], ["waiting-ci", "waiting-review", "done", "blocked"]);
});

test("all four states are ACCEPTED with their arguments, and carry the session and the time", () => {
  assert.deepEqual(parse("waiting-ci", "123"), { declaration: { session: "worker-9", state: "waiting-ci", at: T0, pr: { number: 123 } } });
  assert.deepEqual(parse("waiting-review", "#124"), { declaration: { session: "worker-9", state: "waiting-review", at: T0, pr: { number: 124 } } });
  assert.deepEqual(parse("waiting-ci", "other-repo#7"), { declaration: { session: "worker-9", state: "waiting-ci", at: T0, pr: { number: 7, repoKey: "other-repo" } } });
  assert.deepEqual(parse("done"), { declaration: { session: "worker-9", state: "done", at: T0 } });
  assert.deepEqual(parse("blocked", "460", "which", "label", "is", "it?"), {
    declaration: { session: "worker-9", state: "blocked", at: T0, row: 460, reason: "which label is it?", to: DEFAULT_ANSWERER },
  });
  assert.deepEqual(parseDeclaration(["blocked", "#460", "why"], { session: "worker-9", now: T0, to: "ceo" }),
    { declaration: { session: "worker-9", state: "blocked", at: T0, row: 460, reason: "why", to: "ceo" } }, "--to names who owes the answer");
});

test("each malformed call is REFUSED BY NAME (twin: the well-formed call beside it is accepted)", () => {
  assert.equal(refusalOf(), "no-state");
  assert.equal(refusalOf("finished"), "unknown-state");
  assert.equal(refusalOf("waiting-ci"), "missing-pr");
  assert.equal(refusalOf("waiting-review"), "missing-pr");
  assert.equal(refusalOf("waiting-ci", "soon"), "bad-pr");
  assert.equal(refusalOf("waiting-ci", "0"), "bad-pr");
  assert.equal(refusalOf("waiting-ci", "12", "13"), "unexpected-argument");
  assert.equal(refusalOf("done", "12"), "missing-met", "`done <row>` with no reading is not a close (agent-org#1536)");
  assert.equal(refusalOf("done", "12", "13"), "unexpected-argument", "`done` takes one row: a stray argument is not silently dropped");
  assert.equal(refusalOf("blocked"), "missing-row");
  assert.equal(refusalOf("blocked", "row-one", "why"), "bad-row");
  assert.equal(refusalOf("blocked", "460"), "missing-reason");
  assert.equal(refusalOf("blocked", "460", "   "), "missing-reason");
  assert.equal(parseDeclaration(["done"], { session: null, now: T0 }).hasOwnProperty("refused"), true, "no session to declare as");
  assert.equal((parseDeclaration(["done"], { session: null, now: T0 }) as { refused: { refused: string } }).refused.refused, "no-session");
  assert.equal(refusalOf("done"), undefined);
  assert.equal(refusalOf("waiting-ci", "123"), undefined);
  assert.equal(refusalOf("blocked", "460", "a reason"), undefined);
  const named = parse("blocked", "460") as { refused: { why: string } };
  assert.match(named.refused.why, /needs the reason/, "and the words say what is missing, then the usage");
  assert.match(named.refused.why, /usage: atomaut worker:state/);
});

test("the flags are `--session`, `--to` and `--on` and nothing else (twin: both spellings of a value)", () => {
  assert.deepEqual(splitArgs(["blocked", "460", "why", "--session=worker-9", "--to", "ceo"]), { words: ["blocked", "460", "why"], flags: { session: "worker-9", to: "ceo" }, unknown: [] });
  assert.deepEqual(splitArgs(["blocked", "12", "why", "--on=7"]), { words: ["blocked", "12", "why"], flags: { on: "7" }, unknown: [] });
  assert.deepEqual(splitArgs(["blocked", "12", "why", "--on", "agent-org#7"]), { words: ["blocked", "12", "why"], flags: { on: "agent-org#7" }, unknown: [] });
  assert.deepEqual(splitArgs(["done", "--force"]).unknown, ["--force"]);
  assert.deepEqual(splitArgs(["done", "--session"]).unknown, ["--session"], "a flag with no value is refused, not read as empty");
  assert.deepEqual(splitArgs(["blocked", "12", "why", "--on"]).unknown, ["--on"], "`--on` with no value is refused too");
});

test("`--on` is `blocked` only, is read as a row, owes no answer so carries no `to`, and cannot come with `--to` (twin: without it, the same call is as before)", () => {
  const onParse = (words: string[], on: string | null, to: string | null = null) => parseDeclaration(words, { session: "worker-9", now: T0, on, to });
  const edge = onParse(["blocked", "12", "waiting", "on", "a", "decision"], "7");
  assert.deepEqual(edge, { declaration: { session: "worker-9", state: "blocked", at: T0, row: 12, reason: "waiting on a decision", on: 7 } });
  assert.equal("to" in (edge as { declaration: object }).declaration, false, "no `to`: there is no answer to be owed");
  assert.deepEqual((onParse(["blocked", "agent-org#12", "why"], "agent-org#7") as { declaration: object }).declaration,
    { session: "worker-9", state: "blocked", at: T0, row: 12, rowKey: "agent-org", reason: "why", on: 7, onKey: "agent-org" }, "both rows keep the spelling the file needs to resolve them");
  assert.deepEqual(onParse(["blocked", "460", "why"], null), parse("blocked", "460", "why"), "no `--on`: byte-identical to the declaration it was before");
  assert.equal((onParse(["blocked", "12", "why"], "7", "ceo") as { refused: { refused: string } }).refused.refused, "unexpected-argument", "--on and --to say two things about one wait");
  assert.equal((onParse(["done"], "7") as { refused: { refused: string } }).refused.refused, "unexpected-argument", "`done` names no row it waits on");
  assert.equal((onParse(["waiting-ci", "9"], "7") as { refused: { refused: string } }).refused.refused, "unexpected-argument", "a pull request is not a row it waits on");
  assert.equal((onParse(["blocked", "12", "why"], "abc") as { refused: { refused: string } }).refused.refused, "bad-on", "a malformed `--on` is refused by name");
  assert.equal((onParse(["blocked", "12", "why"], "0") as { refused: { refused: string } }).refused.refused, "bad-on");
});

test("the command exits 1 and names the refusal on stderr: an unknown state, a missing pull request, `blocked` with no reason, an unknown flag", async () => {
  for (const [argv, name] of [
    [["finished", "--session=worker-9"], "unknown-state"],
    [["waiting-ci", "--session=worker-9"], "missing-pr"],
    [["blocked", "460", "--session=worker-9"], "missing-reason"],
    [["done", "--session=worker-9", "--frobnicate"], "unknown-flag"],
  ] as [string[], string][]) {
    const ran = await runMain(argv);
    assert.equal(ran.code, 1, argv.join(" "));
    assert.match(ran.stderr, new RegExp(`^REFUSED ${name}:`), argv.join(" "));
  }
});

test("the command is registered as `worker:state` and its file leads with the header the command table is checked against", () => {
  assert.equal((COMMANDS as Record<string, string>)["worker:state"], "worker-state.ts");
  const head = readFileSync(new URL("./worker-state.ts", import.meta.url), "utf8").split("\n").slice(0, 4).join("\n");
  assert.match(head, /^\/\/ command: worker:state -- /m);
});

// --- the store

test("a declaration written is the declaration read back, one file per session; an absent directory is `nobody declared`, an unreadable one is `could not ask`", () => {
  const dir = scratch("store");
  try {
    const state = `${dir}/${WORKER_STATE_DIR}`;
    assert.deepEqual(readDeclarations(state), { byClaimant: new Map(), unreadable: [] }, "no worker has declared: a fact");
    const mine: Declaration = { session: "worker-9", state: "waiting-ci", at: T0, pr: { number: 9001 } };
    writeDeclaration(state, mine);
    writeDeclaration(state, { session: "worker-8", state: "done", at: T0 });
    assert.deepEqual(readDeclarations(state)?.byClaimant.get("worker-9"), mine);
    assert.deepEqual(readdirSync(state).sort(), ["worker-8.json", "worker-9.json"], "no temp file is left behind");
    writeDeclaration(state, { ...mine, state: "waiting-review", at: T0 + MIN });
    assert.equal(readDeclarations(state)?.byClaimant.get("worker-9")?.state, "waiting-review", "the newest declaration of a session replaces its last");
    writeFileSync(`${state}/worker-7.json`, "{not json");
    const withCorrupt = readDeclarations(state);
    assert.deepEqual(withCorrupt?.unreadable, ["worker-7.json"], "one corrupt file is named and skipped, never the whole directory");
    assert.equal(withCorrupt?.byClaimant.size, 2);
    writeFileSync(`${dir}/not-a-directory`, "x");
    assert.equal(readDeclarations(`${dir}/not-a-directory`), null, "a path that cannot be listed is `could not ask`, not `none`");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- the reading, pure

test("a declaration is FRESH while newer than the turn began: the last delivery to the session, else the claim (twin: the older one is stale)", () => {
  const open = ctx({ ownPrs: [{ number: 9001, checksPending: true }] });
  assert.equal(declarationReading(decl({}), open).kind, "excused");
  const delivered = ctx({ ...open, turnStartedAt: T0 - 2 * MIN });
  const stale = declarationReading(decl({ at: T0 - 5 * MIN }), delivered);
  assert.equal(stale.kind, "stale", "a prompt arrived after the declaration: it belongs to a turn that ended before it");
  assert.equal(declarationReading(decl({ at: T0 - MIN }), delivered).kind, "excused", "the control: declared after the prompt");
  assert.equal(declarationReading(decl({ at: T0 - 90 * MIN }), open).kind, "stale", "and one older than the claim is another claim's");
  assert.equal(declarationReading(undefined, open).kind, "none");
});

test("each state is excused ONLY while the thing it names is true (twin: the same declaration once it is not)", () => {
  const pending = { number: 9001, checksPending: true, reviewDecision: "REVIEW_REQUIRED" };
  assert.equal(declarationReading(decl({}), ctx({ ownPrs: [pending] })).kind, "excused", "waiting-ci: a check is running");
  assert.equal(declarationReading(decl({}), ctx({ ownPrs: [{ ...pending, checksPending: false }] })).kind, "lapsed", "waiting-ci: the checks finished");
  assert.equal(declarationReading(decl({}), ctx({ ownPrs: [], mergedPr: { number: 9001 } })).kind, "lapsed", "waiting-ci: the pull request merged");
  assert.equal(declarationReading(decl({}), ctx({ ownPrs: [{ ...pending, number: 9002 }] })).kind, "lapsed", "waiting-ci: it is ANOTHER pull request that is open");
  assert.equal(declarationReading(decl({ state: "waiting-review" }), ctx({ ownPrs: [{ ...pending, checksPending: false }] })).kind, "excused", "waiting-review: open, review asked");
  assert.equal(declarationReading(decl({ state: "waiting-review" }), ctx({ ownPrs: [{ ...pending, reviewDecision: "CHANGES_REQUESTED" }] })).kind, "lapsed", "waiting-review: changes requested");
  assert.equal(declarationReading(decl({ state: "waiting-review" }), ctx({ ownPrs: [], mergedPr: { number: 9001 } })).kind, "lapsed", "waiting-review: merged");
  assert.equal(declarationReading(decl({ state: "done", pr: undefined }), ctx({ mergedPr: { number: 9001 } })).kind, "excused", "done: the pull request merged");
  assert.equal(declarationReading(decl({ state: "done", pr: undefined }), ctx({ rowClosed: true })).kind, "excused", "done: the row is closed");
  assert.equal(declarationReading(decl({ state: "done", pr: undefined }), ctx({})).kind, "lapsed", "done: the row is open and nothing merged");
  const blocked = decl({ state: "blocked", pr: undefined, row: 460 });
  assert.equal(declarationReading(blocked, ctx({ answersOwed: [DEFAULT_ANSWERER] })).kind, "excused", "blocked: the row carries the answer label");
  assert.equal(declarationReading(blocked, ctx({ answersOwed: [] })).kind, "lapsed", "blocked: the label came off");
  assert.equal(declarationReading({ ...blocked, row: 461 }, ctx({ answersOwed: [DEFAULT_ANSWERER] })).kind, "lapsed", "blocked: on a row the worker does not hold");
});

test("`blocked` is excused by the label of the session it NAMES, and an answer label owed by anyone else does not excuse it (twin: the named one does)", () => {
  const toCeo = decl({ state: "blocked", pr: undefined, row: 460, to: "ceo" });
  assert.equal(declarationReading(toCeo, ctx({ answersOwed: ["ceo"] })).kind, "excused", "--to=ceo and the row carries ceo's label");
  assert.equal(declarationReading(toCeo, ctx({ answersOwed: [DEFAULT_ANSWERER] })).kind, "lapsed", "--to=ceo, and only product-manager's label is on the row");
  assert.equal(declarationReading(toCeo, ctx({ answersOwed: [DEFAULT_ANSWERER, "ceo"] })).kind, "excused", "both labels: the named one is there");
  const unnamed = decl({ state: "blocked", pr: undefined, row: 460 });
  assert.equal(declarationReading(unnamed, ctx({ answersOwed: ["ceo"] })).kind, "lapsed", "no --to means product-manager, so ceo's label is another wait");
  const reading = declarationReading(toCeo, ctx({ answersOwed: [DEFAULT_ANSWERER] }));
  assert.ok(reading.kind === "lapsed" && reading.why.includes("ceo") && reading.why.includes(DEFAULT_ANSWERER), "the order names who it was declared on and what the row carries");
});

test("`--to` naming the worker itself is REFUSED by name: its own answer label is the row waiting on it, which could never excuse the block", () => {
  const refused = parseDeclaration(["blocked", "460", "why"], { session: "worker-9", now: T0, to: "worker-9" });
  assert.ok("refused" in refused && refused.refused.refused === "owed-to-self", JSON.stringify(refused));
});

test("`lastDeliveredTo` reads deliveries TO the session from the wake ledger, and not markers or other sessions' lines", () => {
  const ledger = [
    `${T0 - 50 * MIN}\tworker-9/claim-stalled/row-460/nudge-1`,
    `${T0 - 40 * MIN}\treviewer-12/review/pr-9\tworker-9`,
    `${T0 - 30 * MIN}\tworker-8/claim-stalled/row-461/nudge-2`,
    `${T0 - 20 * MIN}\tRESET`,
    `${T0 - 10 * MIN}\tVOIDED\tworker-9`,
    "not a line",
  ].join("\n");
  assert.equal(lastDeliveredTo(ledger, "worker-9"), T0 - 40 * MIN, "the recipient field counts, a RESET and a VOIDED do not, and another session's line does not");
  assert.equal(lastDeliveredTo(ledger, "worker-8"), T0 - 30 * MIN);
  assert.equal(lastDeliveredTo(ledger, "worker-1"), null);
  assert.equal(lastDeliveredTo("", "worker-9"), null);
});

// --- 2. the gate: the excuse, with no model

after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

test("NEGATIVE CONTROL: an idle worker with a fresh `waiting-ci` for an open PR is NOT nudged; with the PR gone it IS", () => {
  const waiting = dirOf({ state: "waiting-ci", pr: { number: 9460 } });
  assert.deepEqual(nudgedAt({ prs: [prOf(460, { pending: true })], stateDir: waiting }), [], "declared, open, a check running: the wait the worker named");
  assert.equal(nudgedAt({ prs: [], stateDir: waiting })[0], stoppedMinutes, "the same declaration once the pull request is no longer open: stalled, and told within the figure");
  assert.deepEqual(nudgedAt({ prs: [prOf(460)], stateDir: waiting }), [], "agent-org#805: and once the checks have finished, an open pull request is still never a nudge");
  // MERGED is `mergedReading`'s before it is the idle reading's (#2470): a holder whose pull request merged and whose tree is clean is RELEASED, which is a
  // stronger reply than a nudge, and the declaration does not stand between the gate and it. (`declarationReading` calls this declaration `lapsed`, above.)
  const merged = { number: 9460, headRefName: "agent/x-460", mergedAt: "2026-10-10T08:58:00Z" };
  const memory = { 460: { session: "worker-9", idleSince: T0 } };
  const onMerge = claimStallTick({ rows: [rowOf(460, "worker-9")], claimedComments: [claimed(460, "worker-9")], openPrs: [], mergedPrs: [merged], io: noGit, repo: "/repo",
    now: T0 + stoppedMinutes * MIN, restartAt: null, agents: [...STANDING, { label: "worker-9", status: "idle" }], stateDir: waiting, ledger: () => "", log: () => undefined,
    read: () => memory, write: () => undefined } as never) as unknown as Order[];
  assert.deepEqual(onMerge.map((o) => o.release?.why), ["merged"], "the declared PR merged: the worker is not left idle on a declaration that stopped being true");
});

test("an idle worker with NO declaration is nudged at #458's figure (`stoppedMinutes`), not at the 45-minute clock; a `done` herdr status is as idle as `idle`", () => {
  const none = dirOf(null);
  assert.equal(nudgedAt({ stateDir: none })[0], stoppedMinutes, "no PR, no declaration");
  assert.deepEqual(nudgedAt({ prs: [prOf(460, { pending: true })], stateDir: none }), [], "agent-org#805: an open PR with a pending check is never a nudge, declared or not");
  assert.equal(nudgedAt({ stateDir: none, status: "done" })[0], stoppedMinutes);
  assert.deepEqual(nudgedAt({ stateDir: none, status: "working" }), [], "twin: a working worker is not idle");
  const [order] = tickAt(stoppedMinutes, { stateDir: none }, new StallMemory({ 460: { session: "worker-9", idleSince: T0 } }));
  assert.equal(order.cause, "claim-stalled", "its ledger line is #458's `claimed-worker-stalled`, which the cause drives");
  assert.match(order.prompt, /YOU DECLARED NOTHING/);
  assert.match(order.prompt, /atomaut worker:state waiting-ci <pr>/);
  assert.match(order.prompt, /atomaut worker:state blocked <row> <reason>/);
});

test("a declaration older than the worker's last turn, or made before its claim, is no excuse only for a CLOSED pull request (agent-org#805: an open one is never a nudge); with the PR closed the declaration lapses and the worker is nudged at M", () => {
  const waiting = { state: "waiting-ci" as const, pr: { number: 9460 } };
  const world = (dir: string, ledger = ""): World => ({ prs: [prOf(460, { pending: true })], stateDir: dir, ledger });
  const turnBegan = `${T0 - 2 * MIN}\tworker-9/claim-stalled/row-460/nudge-1\n`;
  const old = dirOf(waiting, 5);
  assert.deepEqual(nudgedAt(world(old, turnBegan)), [], "agent-org#805: declared 5 minutes ago, before the prompt that began the turn 2 minutes ago: the open PR is still never a nudge");
  const fresh = dirOf(waiting, 1);
  assert.deepEqual(nudgedAt(world(fresh, turnBegan)), [], "declared 1 minute ago, after that prompt: no nudge either");
  const beforeClaim = dirOf(waiting, 30);
  assert.deepEqual(nudgedAt(world(beforeClaim)), [], "agent-org#805: declared before the claim began: still an open PR, still never a nudge");
  assert.equal(nudgedAt({ ...world(old, turnBegan), prs: [] })[0], stoppedMinutes, "CONTROL: with the PR closed, the declaration is lapsed (its turn ended without declaring) and the worker is nudged at `stoppedMinutes`");
  assert.deepEqual(tickAt(stoppedMinutes, world(old, turnBegan), new StallMemory({ 460: { session: "worker-9", idleSince: T0 } })), [], "and no order at all for the open PR");
});

// --- 3. `blocked` applies the label, and the excuse ends when it is removed

test("`blocked` APPLIES the answer label and posts the reason; the excuse stands while the label does and ends when it is removed", () => {
  const { world, asked } = writableHost("a11ign/agent-org");
  const row = world.rows.get(460)!;
  const parsed = parse("blocked", "460", "the", "spelling", "is", "ambiguous");
  assert.ok("declaration" in parsed);
  const { lines } = applyBlocked(parsed.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]) });
  const wanted = `${ANSWER_PREFIX}${DEFAULT_ANSWERER}`;
  assert.deepEqual(row.labels, [wanted], "the label the gate reads as `answer:<session>`");
  assert.deepEqual(world.labelsCreated, [wanted], "the label exists in the repository (the fake refuses to apply one that does not)");
  assert.deepEqual(opsOf(asked), ["ensureTriageLabel", "addLabelToRowIn", "commentOnIssue"], "the label exists before it is applied, and the reason is posted");
  assert.ok(row.comments.at(-1)?.body.includes("the spelling is ambiguous"), "the comment is the reason");
  assert.match(lines.join("\n"), new RegExp(wanted));

  const dir = dirOf(parsed.declaration, 5);
  const withLabel = { row: rowOf(460, "worker-9", [...row.labels]), stateDir: dir };
  assert.deepEqual(nudgedAt(withLabel), [], "the row carries the label: an answer is owed, and the worker is not stalled");
  row.labels = row.labels.filter((label) => label !== wanted);
  const removed = { row: rowOf(460, "worker-9", [...row.labels]), stateDir: dir };
  assert.equal(nudgedAt(removed)[0], stoppedMinutes, "the same declaration with the label removed: the excuse ended with it");
  const order = tickAt(stoppedMinutes, removed, new StallMemory({ 460: { session: "worker-9", idleSince: T0 } }))[0];
  assert.match(order.prompt, /NO LONGER TRUE/);
});

test("`blocked` whose label GitHub refused writes NOTHING: the exit is 2 and the row is not read as blocked", async () => {
  const dir = scratch("refused-label");
  try {
    const { world } = writableHost("a11ign/agent-org");
    world.failures.set("ensureTriageLabel", Object.assign(new Error("HTTP 403"), { stderr: "HTTP 403: forbidden\n" }));
    const parsed = parse("blocked", "460", "why");
    assert.ok("declaration" in parsed);
    assert.throws(() => applyBlocked(parsed.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]) }), /403/);
    assert.deepEqual([world.rows.get(460)!.labels, world.rows.get(460)!.comments], [[], []], "and nothing was labelled or posted on the row");
    assert.deepEqual(readDeclarations(`${dir}/${WORKER_STATE_DIR}`)?.byClaimant.size, 0, "`main` writes only after the label stood, so nothing is on disk");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- 3b. a ruling already given to this reason is not answered by a repeat (agent-org#1493)

test("POSITIVE CONTROL: a second `blocked` for a reason a manager has ruled on since the worker's own BLOCKED comment writes NO label and NO comment, and names the ruling", () => {
  const { written, lines } = redeclare(REASON, [blockedComment(SESSION_460, REASON, OWN_AT, 1), seatComment("product-manager", RULED_AT, 2)]);
  assert.deepEqual(written, [], "nothing is written: a ruling is not answered by a repeat, and the label is the contract");
  assert.equal(lines.length, 1, "one line is printed");
  assert.ok(lines[0].includes(row460("#issuecomment-2")), "the line names the ruling's comment");
  assert.ok(lines[0].includes(RULED_AT), "and the time it was given");
});

test("NEGATIVE CONTROLS: the ruling stops ONLY the repeat it answers: a different reason, a ruling older than the BLOCKED comment, a worker's own later comment, and no BLOCKED of this session are each labelled and commented as before", () => {
  const own = blockedComment(SESSION_460, REASON, OWN_AT, 1);
  const ruled = seatComment("product-manager", RULED_AT, 2);
  const three = ["ensureTriageLabel", "addLabelToRowIn", "commentOnIssue"];
  assert.deepEqual(redeclare("which label is it?", [own, ruled]).written, three, "a DIFFERENT reason is declared as today");
  assert.deepEqual(redeclare(REASON, [seatComment("product-manager", "2026-10-15T15:00:00Z", 3), own]).written, three, "a ruling OLDER than the last BLOCKED comment answers nothing new");
  assert.deepEqual(redeclare(REASON, [own, seatComment("worker-agent-org-9", RULED_AT, 4, "quoting nobody")]).written, three, "a comment by a WORKER is no ruling");
  assert.deepEqual(redeclare(REASON, [blockedComment("worker-agent-org-9", REASON, OWN_AT, 5), ruled]).written, three, "another session's BLOCKED for the same reason is not this worker's own");
  assert.deepEqual(redeclare(REASON, [ruled]).written, three, "with no BLOCKED comment of its own there is nothing the ruling could answer");
});

test("`rulingOn` takes every manager seat's marker as a ruling, and the newest manager comment decides (twin: a newer comment by another seat is still the manager's)", () => {
  for (const seat of MANAGER_SEATS) {
    const ruling = rulingOn([blockedComment(SESSION_460, REASON, OWN_AT, 1), seatComment(seat, RULED_AT, 2)], blockedDeclaration());
    assert.equal(ruling?.id, "IC_2", `${seat} is a manager seat, so its comment is a ruling`);
  }
  const older = seatComment("orchestrator", "2026-10-15T15:35:00Z", 6);
  const newest = seatComment("ceo", "2026-10-15T15:50:00Z", 7);
  assert.equal(rulingOn([blockedComment(SESSION_460, REASON, OWN_AT, 1), newest, older], blockedDeclaration())?.id, "IC_7");
});

// --- 4. a session herdr reports `blocked` is told once per stall

test("a `blocked` herdr session is sent the declare-or-decide instruction ONCE, and a second tick sends none; a stall that ended and began again is told again", () => {
  const dir = scratch("told");
  const path = `${dir}/${BLOCKED_TOLD_FILE}`;
  const sent: [string, string][] = [];
  const send = (label: string, text: string) => { sent.push([label, text]); };
  const roster = (status: string) => [...STANDING, { label: "worker-4202", status }, { label: "worker-4203", status: "working" }];
  try {
    const first = tellBlocked({ roster: roster("blocked"), path, send });
    assert.deepEqual(first.sent, ["worker-4202"]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], "worker-4202");
    assert.match(sent[0][1], /atomaut worker:state blocked <row> <reason>/, "it names the command");
    assert.match(sent[0][1], /DECIDE IT YOURSELF/, "or to decide and record why");
    assert.equal(sent[0][1], blockedInstruction("worker-4202"));

    const second = tellBlocked({ roster: roster("blocked"), path, send });
    assert.deepEqual(second, { sent: [], untold: [] }, "the same stall, a second tick: nothing sent, and nothing left to log as `BLOCKED`");
    assert.equal(sent.length, 1);

    tellBlocked({ roster: roster("working"), path, send });
    assert.equal(sent.length, 1, "the pane went back to work: nothing sent, and the stall is over");
    tellBlocked({ roster: roster("blocked"), path, send });
    assert.equal(sent.length, 2, "twin: blocked AGAIN is a new stall and is told again");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed send is retried next tick and named, not recorded as told; only worker sessions are told", () => {
  const dir = scratch("told-failed");
  const path = `${dir}/${BLOCKED_TOLD_FILE}`;
  const report: string[] = [];
  let attempts = 0;
  const flaky = () => { if (++attempts === 1) throw new Error("herdr: no such pane"); };
  const roster = [...STANDING, { label: "worker-4202", status: "blocked" }, { label: "reviewer-9", status: "blocked" }];
  try {
    const first = tellBlocked({ roster, path, send: flaky, report: (line) => report.push(line) });
    assert.deepEqual(first.sent, []);
    assert.match(report.join("\n"), /worker-4202: the declare-or-decide instruction could not be sent/);
    assert.deepEqual(first.untold.sort(), ["reviewer-9", "worker-4202"], "both are still reported as blocked: nobody was told");
    const second = tellBlocked({ roster, path, send: flaky, report: (line) => report.push(line) });
    assert.deepEqual(second.sent, ["worker-4202"], "retried, and told");
    assert.deepEqual(second.untold, ["reviewer-9"], "a reviewer is not a worker: it is reported as before, never sent a worker's instruction");
    assert.equal(attempts, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("`blockedToTell` is pure: who is due and who is remembered, both from the listing and the memory", () => {
  const roster = [{ label: "worker-1", status: "blocked" }, { label: "worker-2", status: "blocked" }, { label: "worker-3", status: "idle" }, { label: "ceo", status: "blocked" }];
  assert.deepEqual(blockedToTell(roster, ["worker-2", "worker-3"]), { send: ["worker-1"], told: ["worker-2"] });
  assert.deepEqual(blockedToTell(roster, []), { send: ["worker-1", "worker-2"], told: [] });
});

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
  const byRepo = resolve("a11ign/agent-org#460", unclaimed);
  assert.ok("declaration" in byRepo && byRepo.declaration.repo === "a11ign/agent-org", "a tracker is also named by its owner/name, which is how the first one is spelt");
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

// --- 5. `--on`: a native edge from the held row to the row it waits on, and NO label

test("POSITIVE CONTROL: `blocked 12 --on 7` with 7 open writes the native edge and posts the reason, and makes NO label call", () => {
  const { asked } = writableHost("a11ign/agent-org");
  const edges: { ref: ItemRef; blocker: ItemRef }[] = [];
  const result = resolveOn("12", "7", ON_OPEN);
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
  const edges: { ref: ItemRef; blocker: ItemRef }[] = [];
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
  const refusal = refusalNamed(resolveOn("12", "7", { ...ON_OPEN, "a11ign/agent-org#7": { state: "CLOSED", labels: [] } }));
  assert.equal(refusal?.refused, "on-closed");
  assert.ok(refusal?.why.includes("CLOSED") && refusal.why.includes("no `blockedBy` edge is written"), refusal?.why);
  assert.ok("declaration" in resolveOn("12", "7", ON_OPEN), "twin: the open row is accepted");
  // `main` returns on the refusal before `applyBlocked` is reached, so no `gh` call labels or edges anything for it.
});

// --- `done` closes a row only on a reading (agent-org#1536)

// The detector: a claimant idle on an `in-progress` row whose own VERIFIED note has stood for VERIFIED_CLOSE_MINUTES orders the row closed.

// --- A11-160, step 9: THE CODE HOST IS ASKED FOR WHEN A CALL IS MADE, NOT WHEN A DECLARATION STARTS

