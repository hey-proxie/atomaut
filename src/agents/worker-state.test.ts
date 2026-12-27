/**
 * A merged pull request releases its holder before the idle reading is read, so a fresh declaration does not stand between the gate and that release.
 */
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { COMMANDS } from "../commands.ts";
import { DECLARED_STATES, DEFAULT_ANSWERER, WORKER_STATE_DIR, declarationReading, lastDeliveredTo, parseDeclaration, readDeclarations, splitArguments, writeDeclaration } from "./worker-state.ts";
import type { Declaration } from "./worker-state.ts";
import { forgetActivation } from "../plugins/active.ts";
import type { ParsedDeclaration, RefusedParse, RefusedWhy } from "./worker-state.types.ts";
import { MIN, T0, claimContextOf as context, declarationOf as declaration, parse, runMain, scratch } from "../worker-state/worker-state.test.support.ts";

afterEach(() => forgetActivation());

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
  assert.equal(refusalOf("blocked", "460", " ".repeat(3)), "missing-reason");
  assert.equal(parseDeclaration(["done"], { session: null, now: T0 }).hasOwnProperty("refused"), true, "no session to declare as");
  assert.equal((parseDeclaration(["done"], { session: null, now: T0 }) as RefusedParse).refused.refused, "no-session");
  assert.equal(refusalOf("done"), undefined);
  assert.equal(refusalOf("waiting-ci", "123"), undefined);
  assert.equal(refusalOf("blocked", "460", "a reason"), undefined);
  const named = parse("blocked", "460") as RefusedWhy;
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
  const onParse = (words: string[], on?: string, to?: string) => parseDeclaration(words, { session: "worker-9", now: T0, on, to });
  const edge = onParse(["blocked", "12", "waiting", "on", "a", "decision"], "7");
  assert.deepEqual(edge, { declaration: { session: "worker-9", state: "blocked", at: T0, row: 12, reason: "waiting on a decision", on: 7 } });
  assert.equal("to" in (edge as ParsedDeclaration).declaration, false, "no `to`: there is no answer to be owed");
  assert.deepEqual((onParse(["blocked", "agent-org#12", "why"], "agent-org#7") as ParsedDeclaration).declaration,
    { session: "worker-9", state: "blocked", at: T0, row: 12, rowKey: "agent-org", reason: "why", on: 7, onKey: "agent-org" }, "both rows keep the spelling the file needs to resolve them");
  assert.deepEqual(onParse(["blocked", "460", "why"]), parse("blocked", "460", "why"), "no `--on`: byte-identical to the declaration it was before");
  assert.equal((onParse(["blocked", "12", "why"], "7", "ceo") as RefusedParse).refused.refused, "unexpected-argument", "--on and --to say two things about one wait");
  assert.equal((onParse(["done"], "7") as RefusedParse).refused.refused, "unexpected-argument", "`done` names no row it waits on");
  assert.equal((onParse(["waiting-ci", "9"], "7") as RefusedParse).refused.refused, "unexpected-argument", "a pull request is not a row it waits on");
  assert.equal((onParse(["blocked", "12", "why"], "abc") as RefusedParse).refused.refused, "bad-on", "a malformed `--on` is refused by name");
  assert.equal((onParse(["blocked", "12", "why"], "0") as RefusedParse).refused.refused, "bad-on");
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

test("the command is registered as `worker:state`", () => {
  assert.equal(COMMANDS["worker:state"], "commands/agents/worker-state-cli.ts");
});

test("a declaration written is the declaration read back, one file per session; an absent directory is `nobody declared`, an unreadable one is `could not ask`", () => {
  const directory = scratch("store");
  try {
    assertDeclarationStoreRoundTrips(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertDeclarationStoreRoundTrips(directory: string): void {
  const state = `${directory}/${WORKER_STATE_DIR}`;
  assert.deepEqual(readDeclarations(state), { byClaimant: new Map(), unreadable: [] }, "no worker has declared: a fact");
  const mine: Declaration = { session: "worker-9", state: "waiting-ci", at: T0, pr: { number: 9001 } };
  writeDeclaration(state, mine);
  writeDeclaration(state, { session: "worker-8", state: "done", at: T0 });
  assert.deepEqual(readDeclarations(state)?.byClaimant.get("worker-9"), mine);
  assert.deepEqual(readdirSync(state).toSorted((a, b) => a.localeCompare(b)), ["worker-8.json", "worker-9.json"], "no temp file is left behind");
  writeDeclaration(state, { ...mine, state: "waiting-review", at: T0 + MIN });
  assert.equal(readDeclarations(state)?.byClaimant.get("worker-9")?.state, "waiting-review", "the newest declaration of a session replaces its last");
  writeFileSync(`${state}/worker-7.json`, "{not json");
  const withCorrupt = readDeclarations(state);
  assert.deepEqual(withCorrupt?.unreadable, ["worker-7.json"], "one corrupt file is named and skipped, never the whole directory");
  assert.equal(withCorrupt?.byClaimant.size, 2);
  writeFileSync(`${directory}/not-a-directory`, "x");
  assert.equal(readDeclarations(`${directory}/not-a-directory`), null, "a path that cannot be listed is `could not ask`, not `none`");
}

test("a declaration is FRESH while newer than the turn began: the last delivery to the session, else the claim (twin: the older one is stale)", () => {
  const open = context({ ownPrs: [{ number: 9001, checksPending: true, reviewDecision: null }] });
  assert.equal(declarationReading(declaration({}), open).kind, "excused");
  const delivered = context({ ...open, turnStartedAt: T0 - 2 * MIN });
  const stale = declarationReading(declaration({ at: T0 - 5 * MIN }), delivered);
  assert.equal(stale.kind, "stale", "a prompt arrived after the declaration: it belongs to a turn that ended before it");
  assert.equal(declarationReading(declaration({ at: T0 - MIN }), delivered).kind, "excused", "the control: declared after the prompt");
  assert.equal(declarationReading(declaration({ at: T0 - 90 * MIN }), open).kind, "stale", "and one older than the claim is another claim's");
  assert.equal(declarationReading(undefined, open).kind, "none");
});

test("each state is excused ONLY while the thing it names is true (twin: the same declaration once it is not)", () => {
  const pending = { number: 9001, checksPending: true, reviewDecision: "REVIEW_REQUIRED" };
  assert.equal(declarationReading(declaration({}), context({ ownPrs: [pending] })).kind, "excused", "waiting-ci: a check is running");
  assert.equal(declarationReading(declaration({}), context({ ownPrs: [{ ...pending, checksPending: false }] })).kind, "lapsed", "waiting-ci: the checks finished");
  assert.equal(declarationReading(declaration({}), context({ ownPrs: [], mergedPr: { number: 9001 } })).kind, "lapsed", "waiting-ci: the pull request merged");
  assert.equal(declarationReading(declaration({}), context({ ownPrs: [{ ...pending, number: 9002 }] })).kind, "lapsed", "waiting-ci: it is ANOTHER pull request that is open");
  assert.equal(declarationReading(declaration({ state: "waiting-review" }), context({ ownPrs: [{ ...pending, checksPending: false }] })).kind, "excused", "waiting-review: open, review asked");
  assert.equal(declarationReading(declaration({ state: "waiting-review" }), context({ ownPrs: [{ ...pending, reviewDecision: "CHANGES_REQUESTED" }] })).kind, "lapsed", "waiting-review: changes requested");
  assert.equal(declarationReading(declaration({ state: "waiting-review" }), context({ ownPrs: [], mergedPr: { number: 9001 } })).kind, "lapsed", "waiting-review: merged");
  assert.equal(declarationReading(declaration({ state: "done", pr: undefined }), context({ mergedPr: { number: 9001 } })).kind, "excused", "done: the pull request merged");
  assert.equal(declarationReading(declaration({ state: "done", pr: undefined }), context({ rowClosed: true })).kind, "excused", "done: the row is closed");
  assert.equal(declarationReading(declaration({ state: "done", pr: undefined }), context({})).kind, "lapsed", "done: the row is open and nothing merged");
  const blocked = declaration({ state: "blocked", pr: undefined, row: 460 });
  assert.equal(declarationReading(blocked, context({ answersOwed: [DEFAULT_ANSWERER] })).kind, "excused", "blocked: the row carries the answer label");
  assert.equal(declarationReading(blocked, context({ answersOwed: [] })).kind, "lapsed", "blocked: the label came off");
  assert.equal(declarationReading({ ...blocked, row: 461 }, context({ answersOwed: [DEFAULT_ANSWERER] })).kind, "lapsed", "blocked: on a row the worker does not hold");
});

test("`blocked` is excused by the label of the session it NAMES, and an answer label owed by anyone else does not excuse it (twin: the named one does)", () => {
  const toCeo = declaration({ state: "blocked", pr: undefined, row: 460, to: "ceo" });
  assert.equal(declarationReading(toCeo, context({ answersOwed: ["ceo"] })).kind, "excused", "--to=ceo and the row carries ceo's label");
  assert.equal(declarationReading(toCeo, context({ answersOwed: [DEFAULT_ANSWERER] })).kind, "lapsed", "--to=ceo, and only product-manager's label is on the row");
  assert.equal(declarationReading(toCeo, context({ answersOwed: [DEFAULT_ANSWERER, "ceo"] })).kind, "excused", "both labels: the named one is there");
  const unnamed = declaration({ state: "blocked", pr: undefined, row: 460 });
  assert.equal(declarationReading(unnamed, context({ answersOwed: ["ceo"] })).kind, "lapsed", "no --to means product-manager, so ceo's label is another wait");
  const reading = declarationReading(toCeo, context({ answersOwed: [DEFAULT_ANSWERER] }));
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

const cleanup: string[] = [];

after(() => { for (const directory of cleanup) rmSync(directory, { recursive: true, force: true }); });
