// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- nothing here clears a session or calls gh; every herdr/gh call is absent or injected
/**
 * This is its own file because the acceptance job has no gh token and refuses any test whose imports reach wake.ts's gh runner, so nothing here may call route or clearContext.
 * The sender's declaration is recorded when the order is queued, because nothing downstream can compute whether an order asks for an answer.
 * A resent order keeps a declared decision: the first line must never demote it, and a later FYI never withdraws it.
 * herdr is absent in the end-to-end test, so the roster read fails and the order queues.
 * The tag and the header are charged to the budget, or a batch of decisions overflows the argv limit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { queueOrLose, deepQueueRefusal, DEEP_QUEUE, DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG, STANCE,
  parseStance, stanceNote, EXIT, attributed } from "../sessions/prompt-session-program.ts";
import { handoffId, readHandoffs, queueHandoff, declaresDecision } from "../wake/seat-reset.ts";
import { handoffOrder, handoffBatches, decisionHeader, MAX_LISTED_DECISIONS, PROMPT_ARG_MAX, HANDOFF_BATCH_BYTES } from "../wake/session-endings.ts";
import { handoffBacklog, backlogReport, addressed } from "../wake/fyi-queue.ts";
import type { BacklogOptions, BacklogOrder, CapturedStderr, DecisionFlagged, StderrBody, StderrHolder, StderrWrite, TemporaryDirectoryBody } from "./decision-declaration.types.ts";

const HANDOFF = { id: handoffId("reviewer", "Draft #1963"), session: "reviewer",
  prompt: "Draft #1963", queuedAt: 1_000 };

/**
 * Runs body in a real temporary directory, removed afterwards whatever body does.
 * @param body the code that writes into the directory it is given
 */
function inTemporaryDirectory(body: TemporaryDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), "decision-declaration-"));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const PM = [{ label: "product-manager", status: "working" }];

/**
 * Sends the same declined-PR question as the upgrade tests below, with the stance the call declares.
 * @param path the queue file the order is written to
 * @param stance the stance the sender declares: decision or fyi
 */
function sendDeclined(path: string, stance: "decision" | "fyi") {
  withStderr(() => queueOrLose({ sender: null, label: "product-manager", text: "Do you want #2057 declined?", why: "is working", agents: PM, path, stance,
  }));
}

/** Run `body` with stderr captured -- `queueOrLose` reports there by design. */
function withStderr<T>(body: StderrBody<T>): CapturedStderr<T> {
  let error = "";
  const original = redirectStderrWrite((s: string) => {
    error += s; return true;
  });
  try {
    return { value: body(), err: error };
  } finally {
    restoreStderrWrite(original);
  }
}

function redirectStderrWrite(write: StderrWrite): StderrWrite {
  const original: StderrWrite = process.stderr.write.bind(process.stderr);
  (process.stderr as unknown as StderrHolder).write = write;
  return original;
}

function restoreStderrWrite(original: StderrWrite): void {
  (process.stderr as unknown as StderrHolder).write = original;
}

test("THE DECLARATION IS RECORDED ON THE QUEUE ENTRY -- a decision as true, an FYI as false", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    const send = (text: string, stance?: "decision" | "fyi" | "undeclared") => withStderr(() => queueOrLose({ sender: null, label: "product-manager", text, why: "is working", agents: PM, path, stance,
    }));
    send("Your call: 64 KiB, or nearer the ceiling?", STANCE.DECISION);
    send("Completion report on #2102.", STANCE.FYI);
    send("A report from a sender that has not adopted the flag.");

    const queued = readHandoffs(path);
    assert.equal(queued.length, 3, "the positive control: all three are on disk to be read");
    assert.deepEqual(queued.map((h) => h.decision), [true, false, false],
      "only a declared decision is recorded as one; FYI and no declaration are both `false`");
  });
});

test("RE-SENDING THE SAME WORDS WITH --decision UPGRADES THE ORDER RATHER THAN QUEUEING IT TWICE", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    sendDeclined(path, STANCE.FYI);
    sendDeclined(path, STANCE.DECISION);
    const queued = readHandoffs(path);
    assert.equal(queued.length, 1, "one order");
    assert.equal(queued[0].decision, true, "and it is the declared decision");
  });
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    sendDeclined(path, STANCE.DECISION);
    sendDeclined(path, STANCE.FYI);
    assert.equal(readHandoffs(path)[0].decision, true, "a later FYI never withdraws a declared ask");
  });
});

test("THE AUTHOR IS TOLD WHAT WAS RECORDED, and the default is STATED, not silent", () => {
  inTemporaryDirectory((directory) => {
    const said = (stance: "decision" | "fyi" | "undeclared", text: string) => withStderr(() => queueOrLose({
      label: "product-manager", text, why: "is working", agents: PM, sender: null, path: join(directory, "q"), stance,
    })).err;
    assert.match(said(STANCE.DECISION, "d"), /DECLARED DECISION[^\n]*bundle header/);
    assert.match(said(STANCE.DECISION, "d2"), /WHAT CLEARS IT[^\n]*answer:<session>[^\n]*#928/,
      "a decision is asked to name what clears it -- and pointed at the label where a row exists");
    assert.match(said(STANCE.FYI, "f"), /DECLARED FYI/);
    const silent = said(STANCE.UNDECLARED, "u");
    assert.match(silent, /NO DECLARATION, SO THIS IS RECORDED AS FYI \(the default\)/);
    assert.ok(silent.includes(DECISION_FLAG), "and names the flag that changes it");
  });
  assert.ok(stanceNote(STANCE.UNDECLARED).length > 0, "the default is never the empty string");
});

test("--decision, --fyi and the older --needs-decision are parsed, and NONE is left in the text", () => {
  assert.deepEqual(parseStance(["ceo", "hello", "there"]),
    { stance: STANCE.UNDECLARED, rest: ["ceo", "hello", "there"] }, "the default is FYI");
  assert.deepEqual(parseStance([DECISION_FLAG, "ceo", "hello"]),
    { stance: STANCE.DECISION, rest: ["ceo", "hello"] });
  assert.deepEqual(parseStance(["ceo", FYI_FLAG, "hello"]),
    { stance: STANCE.FYI, rest: ["ceo", "hello"] });
  assert.deepEqual(parseStance(["ceo", "hello", NEEDS_DECISION_FLAG]),
    { stance: STANCE.DECISION, rest: ["ceo", "hello"] },
    "#2167's spelling is the same declaration, kept as an alias so the rules file stays true");
  assert.deepEqual(parseStance(["--ledger=/tmp/l", "ceo", "x", DECISION_FLAG]),
    { stance: STANCE.DECISION, rest: ["ceo", "x"] }, "and --ledger is still stripped beside them");
});

test("BOTH --decision AND --fyi IS REFUSED, not resolved for the sender", () => {
  const both = parseStance(["ceo", "x", DECISION_FLAG, FYI_FLAG]);
  assert.match(String(both.refusal), /contradict/);
  assert.equal("stance" in both, false, "no stance is picked: choosing one would be inferring it");
  assert.match(String(parseStance(["ceo", "x", NEEDS_DECISION_FLAG, FYI_FLAG]).refusal), /contradict/,
    "the alias contradicts --fyi too");
});

test("the deep-queue refusal names the flag that is now the canonical spelling", () => {
  const mine = { session: "product-manager", waiting: DEEP_QUEUE, oldestMs: 3_600_000, stale: 0, decisions: 0 };
  const refusal = deepQueueRefusal(mine, { label: "product-manager", text: "r", decision: false });
  assert.ok(refusal?.includes(DECISION_FLAG), "the refusal tells the author to type --decision");
  assert.equal(deepQueueRefusal(mine, { label: "product-manager", text: "r", decision: true }), null);
});

test("END TO END: the real command records --decision on the queue and strips it from the text", () => {
  inTemporaryDirectory((directory) => {
    const run = (...arguments_: string[]) => spawnSync(process.execPath,
      [fileURLToPath(new URL("../sessions/prompt-session.ts", import.meta.url)),
        `--ledger=${join(directory, "wake-ledger")}`, ...arguments_],
      { encoding: "utf8", env: { ...process.env, PATH: directory }, timeout: 30_000 });
    const asked = run("ceo", "Ratify", "64", "KiB?", DECISION_FLAG);
    const fyi = run("ceo", "Completion", "report", "on", "#1");
    assert.equal(asked.status, EXIT.QUEUED, asked.stderr);
    assert.equal(fyi.status, EXIT.QUEUED, fyi.stderr);
    const queued = readHandoffs(join(directory, "prompt-session-handoffs"));
    assert.deepEqual(queued.map((h) => [h.prompt, h.decision]),
      [[attributed("Ratify 64 KiB?", null), true], [attributed("Completion report on #1", null), false]],
      "the flag reached the entry, and the text is what the author typed without it (behind the asker "
      + "line, #2344 -- herdr is absent here, so the sender is unknown)");
    assert.equal(run("ceo", "x", DECISION_FLAG, FYI_FLAG).status, EXIT.REFUSED);
  });
});

/**
 * Builds `count` orders that all open like a routine report, so a header that classified the opening line would list none of the declared ones or all of them.
 * @param count how many orders to build
 * @param decisions the 1-based positions of the orders the sender declared as asks
 * @param now the time the orders are aged against
 */
function declared(count: number, decisions: readonly number[], now: number) {
  return backlogOf({ count, now }).map((handoff, index) => ({
    ...handoff,
    prompt: `Completion report from worker-judge on row #${2000 + index}. Your call: 64 KiB, or nearer the ceiling?`,
    decision: decisions.includes(index + 1),
  }));
}

/**
 * Builds `count` queued orders for one session, oldest first.
 * @param options the orders to build
 * @param options.count how many orders to build
 * @param options.now the time the orders are aged against
 * @param options.gap minutes between consecutive orders
 */
function backlogOf({ count, now, gap = 10 }: BacklogOptions): BacklogOrder[] {
  const session = "product-manager";
  return Array.from({ length: count }, (_, index) => ({
    id: `handoff/${session}/${String(index).padStart(4, "0")}`,
    session,
    prompt: `report ${index}`,
    queuedAt: now - (count - index) * gap * 60_000,
  }));
}

test("ONLY A LITERAL `true` IS A DECLARED DECISION, and no field at all is FYI", () => {
  assert.equal(declaresDecision({ decision: true }), true);
  assert.equal(declaresDecision({ decision: false }), false);
  assert.equal(declaresDecision({}), false, "an entry written before the field existed is FYI");
  assert.equal(declaresDecision({ decision: "true" }), false, "a string is not a declaration");
  assert.equal(declaresDecision({ decision: 1 }), false);
  assert.equal(declaresDecision(undefined), false);
});

test("queueHandoff WRITES THE DECLARATION on every entry, FYI included", () => {
  const written: string[] = [];
  const write = ((_p: string, d: string) => { written.push(d); }) as never;
  const mkdir = (() => undefined) as never;
  const asked = queueHandoff("/q/h", { session: "ceo", prompt: "Ratify?", decision: true, write, mkdir });
  const plain = queueHandoff("/q/h", { session: "ceo", prompt: "Done.", write, mkdir });
  assert.equal(asked.decision, true);
  assert.equal(plain.decision, false, "the default is FYI, and it is written rather than left absent");
  assert.deepEqual(written.map((w) => JSON.parse(w).decision), [true, false],
    "and it is what reaches the file, not only what the function returns");
});

/**
 * Reads a queue file written as the given lines, one JSON entry per line.
 * @param lines the entries to write, each one JSON-encoded on its own line
 */
const readLines = (...lines: object[]) =>
  readHandoffs("q", (() => lines.map((line) => JSON.stringify(line)).join("\n")) as never);

test("A DUPLICATE CANNOT DEMOTE A DECLARED DECISION, in either order, and the wait is still the first", () => {
  const fyi = { ...HANDOFF, decision: false, queuedAt: 1_000 };
  const asks = { ...HANDOFF, decision: true, queuedAt: 9_000 };
  for (const got of [readLines(fyi, asks), readLines(asks, fyi)]) {
    assert.equal(got.length, 1, "one order");
    assert.equal((got[0] as DecisionFlagged).decision, true, "the declared ask survives");
  }
  assert.equal(readLines(fyi, asks)[0].queuedAt, 1_000, "an upgrade takes the flag, NOT the later clock");
  assert.equal(readLines(asks, fyi)[0].queuedAt, 9_000);
  assert.equal((readLines(fyi, { ...fyi, queuedAt: 2_000 })[0] as DecisionFlagged).decision, false);
});

test("THE HEADER LISTS THE ORDERS THAT DECLARED, by the numbers their headings carry", () => {
  const now = 10 * 60 * 60 * 1000;
  const [batch] = handoffBatches(declared(27, [4, 9, 20], now), { now });
  const header = batch.prompt.split("--- ORDER 1 of 27", 1)[0];

  assert.match(header, /DECISIONS DECLARED: 3 of 27 orders ask you for an answer -- ORDER 4, ORDER 9, ORDER 20/,
    "a count and the numbered list, ABOVE the orders");
  assert.ok(header.includes("Read those first"), "and what to do with it");
  assert.match(batch.prompt, /--- ORDER 9 of 27 \(DECISION\), queued/, "the number is the one on the heading");
  assert.match(batch.prompt, /--- ORDER 8 of 27, queued/, "an FYI heading carries no tag");
  assert.equal(batch.prompt.match(/\(DECISION\)/g)?.length, 3, "exactly the three declared headings are tagged");
});

test("A BUNDLE WITH NO DECLARED DECISION SAYS SO, AND SAYS WHAT THAT DOES NOT PROVE", () => {
  const now = 10 * 60 * 60 * 1000;
  const [batch] = handoffBatches(declared(5, [], now), { now });
  assert.match(batch.prompt, /DECISIONS DECLARED: none of these 5 orders/);
  assert.match(batch.prompt, /counted as FYI, so this is what was DECLARED, not proof that nothing here asks/,
    "silence is stated as a reading of declarations, never as 'nothing asks'");
  assert.match(batch.prompt, /`answer:` label/, "and points a row-attached ask at the label");
  assert.doesNotMatch(batch.prompt, /\(DECISION\)/);
});

test("THE LIST IS CAPPED, so a batch of all-decisions cannot spend the wrapper reserve", () => {
  const now = 10 * 60 * 60 * 1000;
  const all = decisionHeader(declared(200, Array.from({ length: 200 }, (_, i) => i + 1), now));
  assert.match(all, new RegExp(`200 of 200 orders ask you for an answer -- ORDER 1, ORDER 2,`));
  assert.ok(all.includes(`ORDER ${MAX_LISTED_DECISIONS}`) && !all.includes(`ORDER ${MAX_LISTED_DECISIONS + 1},`),
    "the list stops at the cap");
  assert.match(all, new RegExp(String.raw`and ${200 - MAX_LISTED_DECISIONS} more \(each is tagged`),
    "and says how many it left out, and where to find them");
  assert.ok(Buffer.byteLength(all, "utf8") < 1_024, "so its size does not grow with the batch");
});

test("A BATCH OF ALL DECISIONS STILL RENDERS UNDER THE BUDGET, the tag and the header charged", () => {
  const now = 10 * 60 * 60 * 1000;
  const many = backlogOf({ count: 3_000, now, gap: 0 }).map((h) => ({ ...h, prompt: "x", decision: true }));
  const [batch] = handoffBatches(many, { now });
  const argv = Buffer.byteLength(addressed(batch, "product-manager"), "utf8");
  assert.ok(batch.ids.length > 500, "the positive control: a large batch really was built");
  assert.ok(argv <= HANDOFF_BATCH_BYTES, `${argv} bytes rendered, inside the ${HANDOFF_BATCH_BYTES} budget`);
  assert.ok(argv < PROMPT_ARG_MAX);
});

test("ONE declared decision is still ONE order -- its wording is unchanged and nothing is bundled", () => {
  const [only] = handoffBatches([{ ...HANDOFF, decision: true }], { now: HANDOFF.queuedAt + 40 * 60_000 });
  assert.equal(only.causeKey, HANDOFF.id);
  assert.equal(only.prompt, handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000).prompt);
  assert.doesNotMatch(only.prompt, /DECISIONS DECLARED/, "a header is for a bundle, which a lone order is not");
});

test("THE BACKLOG COUNTS DECLARED DECISIONS PER TARGET, so the queue reads for what is owed", () => {
  const now = 10 * 60 * 60 * 1000;
  const [row] = handoffBacklog(declared(12, [2, 5, 7], now), now);
  assert.equal(row.waiting, 12);
  assert.equal(row.decisions, 3, "a floor on what is owed: undeclared orders are FYI");
  assert.match(backlogReport([row]).join(""), /12 authored order\(s\) waiting[^\n]*, 3 declared as asking for a decision/);
  const [none] = handoffBacklog(backlogOf({ count: 4, now }), now);
  assert.equal(none.decisions, 0);
  assert.doesNotMatch(backlogReport([none]).join(""), /declared as asking/);
});

test("pending is read off `delivered`, NOT off `id` -- a delivered decision is no longer owed", () => {
  const asks = { ...HANDOFF, decision: true };
  const raw = [JSON.stringify(asks), JSON.stringify({ delivered: asks.id, at: 5 })].join("\n");
  assert.equal(handoffBacklog(readHandoffs("q", (() => raw) as never)).length, 0);
  const again = [raw, JSON.stringify({ ...asks, queuedAt: 7_000 })].join("\n");
  assert.equal(handoffBacklog(readHandoffs("q", (() => again) as never), 8_000)[0].decisions, 1,
    "and re-queued after delivery it is owed again");
});
