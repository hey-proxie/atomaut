/**
 * A merged pull request releases its holder before the idle reading is read, so a fresh declaration does not stand between the gate and that release.
 */
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";

import { COMMANDS } from "../commands.ts";
import { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
import { forgetActivation } from "../plugins/active.ts";
import { lastDeliveredTo } from "../worker-state/declaration-reading.ts";
import { DECLARED_STATES } from "../worker-state/declaration-shapes.ts";
import { readDeclarations, WORKER_STATE_DIR, writeDeclaration } from "../worker-state/declaration-store.ts";
import { parseDeclaration, splitArguments } from "../worker-state/declare-parse.ts";
import type { Declaration } from "../worker-state/index.types.ts";
import { MIN, parse, runMain, scratch, T0 } from "../worker-state/worker-state.test.support.ts";
import type { ParsedDeclaration, RefusedParse, RefusedWhy } from "./worker-state.types.ts";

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
  assert.equal(Object.hasOwn(parseDeclaration(["done"], { session: null, now: T0 }), "refused"), true, "no session to declare as");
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
