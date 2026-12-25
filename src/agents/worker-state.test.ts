/**
 * A merged pull request releases its holder before the idle reading is read, so a fresh declaration does not stand between the gate and that release.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh`, `git` or `herdr` is run; the rows, pull requests, listing and clock are fixtures, the rows `blocked` writes are the fake code host's, and the only files written are in temporary directories (a11ign/agent-org#460)
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { claimStallTick } from "../work-gate/claim-stall-tick.ts";
import { StallMemory } from "../claim-stall/stall-memory.test.support.ts";
import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import { COMMANDS } from "../commands.ts";
import { STOPPED_CLAIMANT_MINUTES } from "../claims/idle-claimant.ts";
import { DECLARED_STATES, DEFAULT_ANSWERER, WORKER_STATE_DIR, applyBlocked, declarationReading, lastDeliveredTo, parseDeclaration, readDeclarations, splitArguments, writeDeclaration, type Declaration } from "./worker-state.ts";
import { forgetActivation } from "../plugins/active.ts";
import { MIN, NO_RUN, STANDING, T0, claimed, claimContextOf, declarationOf, declared, fakeWriter, opsOf, parse, runMain, scratch, writableHost } from "../worker-state/worker-state.test.support.ts";

afterEach(() => forgetActivation());

const stoppedMinutes = STOPPED_CLAIMANT_MINUTES;

const refusalOf = (...words: string[]): string | undefined => {
  const parsed = parse(...words);
  return "refused" in parsed ? parsed.refused.refused : undefined;
};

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
  assert.deepEqual(splitArguments(["blocked", "460", "why", "--session=worker-9", "--to", "ceo"]), { words: ["blocked", "460", "why"], flags: { session: "worker-9", to: "ceo" }, unknown: [] });
  assert.deepEqual(splitArguments(["blocked", "12", "why", "--on=7"]), { words: ["blocked", "12", "why"], flags: { on: "7" }, unknown: [] });
  assert.deepEqual(splitArguments(["blocked", "12", "why", "--on", "agent-org#7"]), { words: ["blocked", "12", "why"], flags: { on: "agent-org#7" }, unknown: [] });
  assert.deepEqual(splitArguments(["done", "--force"]).unknown, ["--force"]);
  assert.deepEqual(splitArguments(["done", "--session"]).unknown, ["--session"], "a flag with no value is refused, not read as empty");
  assert.deepEqual(splitArguments(["blocked", "12", "why", "--on"]).unknown, ["--on"], "`--on` with no value is refused too");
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
    await assertRefusesByName(argv, name);
  }
});

async function assertRefusesByName(argv: string[], name: string): Promise<void> {
  const ran = await runMain(argv);
  assert.equal(ran.code, 1, argv.join(" "));
  assert.match(ran.stderr, new RegExp(`^REFUSED ${name}:`), argv.join(" "));
}

test("the command is registered as `worker:state` and its file leads with the header the command table is checked against", () => {
  assert.equal((COMMANDS as Record<string, string>)["worker:state"], "agents/worker-state.ts");
  const head = readFileSync(new URL("./worker-state.ts", import.meta.url), "utf8").split("\n").slice(0, 4).join("\n");
  assert.match(head, /^\/\/ command: worker:state -- /m);
});

test("a declaration written is the declaration read back, one file per session; an absent directory is `nobody declared`, an unreadable one is `could not ask`", () => {
  const dir = scratch("store");
  try {
    assertDeclarationStoreRoundTrips(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertDeclarationStoreRoundTrips(dir: string): void {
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
}

test("a declaration is FRESH while newer than the turn began: the last delivery to the session, else the claim (twin: the older one is stale)", () => {
  const open = claimContextOf({ ownPrs: [{ number: 9001, checksPending: true }] });
  assert.equal(declarationReading(declarationOf({}), open).kind, "excused");
  const delivered = claimContextOf({ ...open, turnStartedAt: T0 - 2 * MIN });
  const stale = declarationReading(declarationOf({ at: T0 - 5 * MIN }), delivered);
  assert.equal(stale.kind, "stale", "a prompt arrived after the declaration: it belongs to a turn that ended before it");
  assert.equal(declarationReading(declarationOf({ at: T0 - MIN }), delivered).kind, "excused", "the control: declared after the prompt");
  assert.equal(declarationReading(declarationOf({ at: T0 - 90 * MIN }), open).kind, "stale", "and one older than the claim is another claim's");
  assert.equal(declarationReading(undefined, open).kind, "none");
});

test("each state is excused ONLY while the thing it names is true (twin: the same declaration once it is not)", () => {
  const pending = { number: 9001, checksPending: true, reviewDecision: "REVIEW_REQUIRED" };
  assert.equal(declarationReading(declarationOf({}), claimContextOf({ ownPrs: [pending] })).kind, "excused", "waiting-ci: a check is running");
  assert.equal(declarationReading(declarationOf({}), claimContextOf({ ownPrs: [{ ...pending, checksPending: false }] })).kind, "lapsed", "waiting-ci: the checks finished");
  assert.equal(declarationReading(declarationOf({}), claimContextOf({ ownPrs: [], mergedPr: { number: 9001 } })).kind, "lapsed", "waiting-ci: the pull request merged");
  assert.equal(declarationReading(declarationOf({}), claimContextOf({ ownPrs: [{ ...pending, number: 9002 }] })).kind, "lapsed", "waiting-ci: it is ANOTHER pull request that is open");
  assert.equal(declarationReading(declarationOf({ state: "waiting-review" }), claimContextOf({ ownPrs: [{ ...pending, checksPending: false }] })).kind, "excused", "waiting-review: open, review asked");
  assert.equal(declarationReading(declarationOf({ state: "waiting-review" }), claimContextOf({ ownPrs: [{ ...pending, reviewDecision: "CHANGES_REQUESTED" }] })).kind, "lapsed", "waiting-review: changes requested");
  assert.equal(declarationReading(declarationOf({ state: "waiting-review" }), claimContextOf({ ownPrs: [], mergedPr: { number: 9001 } })).kind, "lapsed", "waiting-review: merged");
  assert.equal(declarationReading(declarationOf({ state: "done", pr: undefined }), claimContextOf({ mergedPr: { number: 9001 } })).kind, "excused", "done: the pull request merged");
  assert.equal(declarationReading(declarationOf({ state: "done", pr: undefined }), claimContextOf({ rowClosed: true })).kind, "excused", "done: the row is closed");
  assert.equal(declarationReading(declarationOf({ state: "done", pr: undefined }), claimContextOf({})).kind, "lapsed", "done: the row is open and nothing merged");
  const blocked = declarationOf({ state: "blocked", pr: undefined, row: 460 });
  assert.equal(declarationReading(blocked, claimContextOf({ answersOwed: [DEFAULT_ANSWERER] })).kind, "excused", "blocked: the row carries the answer label");
  assert.equal(declarationReading(blocked, claimContextOf({ answersOwed: [] })).kind, "lapsed", "blocked: the label came off");
  assert.equal(declarationReading({ ...blocked, row: 461 }, claimContextOf({ answersOwed: [DEFAULT_ANSWERER] })).kind, "lapsed", "blocked: on a row the worker does not hold");
});

test("`blocked` is excused by the label of the session it NAMES, and an answer label owed by anyone else does not excuse it (twin: the named one does)", () => {
  const toCeo = declarationOf({ state: "blocked", pr: undefined, row: 460, to: "ceo" });
  assert.equal(declarationReading(toCeo, claimContextOf({ answersOwed: ["ceo"] })).kind, "excused", "--to=ceo and the row carries ceo's label");
  assert.equal(declarationReading(toCeo, claimContextOf({ answersOwed: [DEFAULT_ANSWERER] })).kind, "lapsed", "--to=ceo, and only product-manager's label is on the row");
  assert.equal(declarationReading(toCeo, claimContextOf({ answersOwed: [DEFAULT_ANSWERER, "ceo"] })).kind, "excused", "both labels: the named one is there");
  const unnamed = declarationOf({ state: "blocked", pr: undefined, row: 460 });
  assert.equal(declarationReading(unnamed, claimContextOf({ answersOwed: ["ceo"] })).kind, "lapsed", "no --to means product-manager, so ceo's label is another wait");
  const reading = declarationReading(toCeo, claimContextOf({ answersOwed: [DEFAULT_ANSWERER] }));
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

const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };

const rowOf = (number: number, session: string, labels: string[] = []) => ({ number, title: `row ${number}`, body: "", blockedBy: { nodes: [] },
  labels: ["in-progress", `session:${session}`, ...labels].map((name) => ({ name })) });

const prOf = (row: number, { pending = false } = {}) => ({ number: 9000 + row, headRefName: `agent/x-${row}`, reviewDecision: "REVIEW_REQUIRED", labels: [],
  statusCheckRollup: [pending
    ? { name: "gate", status: "IN_PROGRESS", startedAt: "2026-10-10T08:50:00Z", completedAt: "0001-01-01T00:00:00Z" }
    : { name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-10T08:50:00Z", completedAt: "2026-10-10T08:55:00Z" }] });

type Order = { session: string; cause: string; causeKey: string; prompt: string; release?: { why: string } };

type World = { row?: ReturnType<typeof rowOf>; prs?: object[]; merged?: object[] | null; status?: string; stateDir: string; ledger?: string; log?: string[] };

/**
 * The minutes, one per tick a minute apart from 0 to `until`, at which this world nudges.
 * @param world the rows, pull requests and state directory the ticks read
 * @param until the last minute to tick at
 */
function nudgedAt(world: World, until = 60): number[] {
  const memory = new StallMemory();
  const at: number[] = [];
  for (let m = 0; m <= until; m++) if (tickAt(m, world, memory).length > 0) at.push(m);
  return at;
}

/**
 * One tick at `minutes` after T0, with the nudge memory surviving between calls as the state file does; releases are filtered out, a release is not a nudge.
 * @param minutes the minutes after T0 the tick runs at
 * @param world the rows, pull requests and state directory the tick reads
 * @param memory the nudge memory the tick reads and writes
 */
function tickAt(minutes: number, world: World, memory: StallMemory): Order[] {
  const orders = claimStallTick({ rows: [world.row ?? rowOf(460, "worker-9")], claimedComments: [claimed(460, "worker-9")], openPrs: world.prs ?? [], mergedPrs: world.merged ?? null,
    io: noGit, repo: "/repo", now: T0 + minutes * MIN, restartAt: null, agents: [...STANDING, { label: "worker-9", status: world.status ?? "idle" }], stateDir: world.stateDir,
    ledger: () => world.ledger ?? "", log: (line: string) => world.log?.push(line),
    read: () => memory.read(), write: (_path: string, state: object) => memory.write(state),
  } as never) as unknown as Order[];
  return orders.filter((o) => o.release === undefined);
}

const cleanup: string[] = [];

const dirOf = (declaration: Omit<Declaration, "session" | "at"> | null, minutesBefore = 5): string => {
  const dir = declaration === null ? scratch("none") : declared(declaration, minutesBefore);
  cleanup.push(dir);
  return dir;
};

after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

test("NEGATIVE CONTROL: an idle worker with a fresh `waiting-ci` for an open PR is NOT nudged; with the PR gone it IS", () => {
  const waiting = dirOf({ state: "waiting-ci", pr: { number: 9460 } });
  assert.deepEqual(nudgedAt({ prs: [prOf(460, { pending: true })], stateDir: waiting }), [], "declared, open, a check running: the wait the worker named");
  assert.equal(nudgedAt({ prs: [], stateDir: waiting })[0], stoppedMinutes, "the same declaration once the pull request is no longer open: stalled, and told within the figure");
  assert.deepEqual(nudgedAt({ prs: [prOf(460)], stateDir: waiting }), [], "agent-org#805: and once the checks have finished, an open pull request is still never a nudge");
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
