// no-token: gh -- reached only through fleet-gated-nightly.ts's own import closure (the board's `gh` runner), never
// called here: the rows are the fake code host's (A11-160, step 9) and every `performFiring` test below injects its
// own `herdrRun` stub, so this file never spawns a real `gh` or `herdr`.
/**
 * #1830: THE FIRING MUST NEVER REPORT "EXAMINED 0" AS "ALL ROWS COVERED" -- the row's own Mutation.
 * `examinedComment([], ...)` is the direct pin. `fleetGatedRows` throwing rather than returning `[]` on a
 * refused `gh` call is `work-gate.test.ts`'s own rule (`readPrs`/`readReadyRows` never coerce a refusal
 * to an empty queue) applied to this firing's one read.
 *
 * `performFiring` below is `main`'s own orchestration, injectable exactly as `work-gate.ts`'s
 * `performActions` is (PR #1844, reviewer-2 at `c8f4499f`): before this, only the pure helpers
 * (`examinedComment`, `wakeText`, `fleetGatedRows`) were under test, and `main` itself was not -- proved
 * by swapping the real #914 comment for a print and showing the acceptance command still passed. This is
 * the CONSUMER half the file used to warn would carry these tokens on purpose: it reaches the code host's rows
 * and `herdr` by name, injected, never spawned for real. The argument list of the listing and its answer's shape are
 * the plugin's (`plugins/github/rows/class-row-reads.test.ts`); here the world is seeded with rows.
 */
import { after, afterEach, test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { fleetGatedRows, examinedComment, wakeText, performFiring as settlingPerformFiring, STANDING_ROW, SESSION }
  from "../fleet-gated-nightly.ts";
import { FLEET_GATED_SELECTOR } from "../work-gate/causes/rows-fleet-batch.ts";
import { PROMPT_REFUSED_PREFIX } from "../prompt-session.ts";
import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, pauseRefusal, writeAccountLimits } from "../account-limit.ts";
import { herdrAgentName } from "../herdr-agents.ts";
import { withMachineryFlag } from "../org-health.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { emptyCanaryState } from "../org-health/fleet-build-readings.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";

const scratch = mkdtempSync(join(tmpdir(), "fleet-gated-nightly-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => forgetActivation());

const standingComments = (world: ReturnType<typeof worldWith>) => world.rows.get(Number(STANDING_ROW))!.comments;
/** The fake code host in place with the standing row #914 and one open row per number in `gated` carrying the fleet-gated label. */
function worldWith(gated: number[]) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const { rowsWorld: world } = host;
  world.rows.set(Number(STANDING_ROW), fakeRow(world, Number(STANDING_ROW), { title: "the standing record" }));
  for (const number of gated) world.rows.set(number, fakeRow(world, number, { labels: [FLEET_GATED_SELECTOR.label] }));
  return world;
}
/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/** `deps` with a clear `allowance` unless the test gives one, so that no test reads this machine's pause or transcripts (HEY-86). */
const performFiring: typeof settlingPerformFiring = (deps) => settlingPerformFiring({ allowance: () => null, ...deps, sleep: noSettle });


const FIRED_AT = "2026-09-22T01:00:03.412Z";

test("MUTATION target: an empty fleet-gated set reads `examined 0`, never `all rows covered`", () => {
  const comment = examinedComment([], FIRED_AT);
  assert.match(comment, /examined 0 row/);
  assert.doesNotMatch(comment, /all rows covered/i);
  assert.match(comment, /Nobody woken/);
});

testEach("a non-empty set names every row number, not just the count", [
  { name: "the count", pattern: /examined 3 row/ },
  { name: "row #1768", pattern: /#1768/ },
  { name: "row #71", pattern: /#71/ },
  { name: "row #44", pattern: /#44/ },
  { name: "the fleet-gated command", pattern: /`fleet-gated`/ },
], (expectation) => {
  const comment = examinedComment([{ number: 1768 }, { number: 71 }, { number: 44 }], FIRED_AT);
  assert.match(comment, expectation.pattern);
});

test("the comment states the fired-at timestamp it was measured at", () => {
  const comment = examinedComment([{ number: 1 }], FIRED_AT);
  assert.match(comment, new RegExp(FIRED_AT.replace(/[.:]/g, "\\$&")));
});

testEach("wakeText hands the woken session the row list, so it does not wake to go and look", [
  { name: "row #1768", pattern: /#1768/ },
  { name: "row #44", pattern: /#44/ },
  { name: "the by-row batch wording", pattern: /by-row batch/ },
  { name: "row #914", pattern: /#914/ },
], (expectation) => {
  const text = wakeText([{ number: 1768 }, { number: 44 }]);
  assert.match(text, expectation.pattern);
});

test("wakeText on an empty list still reads as a sentence, not a template artefact", () => {
  const text = wakeText([]);
  assert.match(text, /0 row/);
  assert.doesNotMatch(text, /undefined/);
});

test("fleetGatedRows lists the open rows that carry the fleet-gated label, on any milestone and whatever else they carry", () => {
  const world = worldWith([5]);
  world.rows.set(6, fakeRow(world, 6, { labels: ["backlog"] }));
  world.rows.set(7, fakeRow(world, 7, { labels: [FLEET_GATED_SELECTOR.label], state: "CLOSED" }));
  world.rows.set(8, fakeRow(world, 8, { labels: [FLEET_GATED_SELECTOR.label, "backlog"], milestone: { number: 3, title: "off the path", description: null, dueOn: null } }));
  assert.deepEqual(fleetGatedRows().map((row) => row.number), [8, 5], "#2443: an off-path row must be named too; an unlabelled row and a closed one are not");
});

test("MUTATION target: a refused read THROWS -- it must never be swallowed into `[]`, "
  + "which this firing's own comment would then report as `examined 0` for a read that never happened", () => {
  worldWith([5]).failures.set("openRowsCarryingLabel", new Error("gh: authentication required"));
  assert.throws(() => fleetGatedRows(), /authentication required/);
});

/** The bound the listing was asked with, discovered from the call it made rather than restated here. */
function limitAsked(world: ReturnType<typeof worldWith>): number {
  fleetGatedRows();
  return Number(/limit=(\d+)$/.exec(world.calls.at(-1)!)![1]);
}

test("fleetGatedRows asks for more than the code host's own default page", () => {
  const DEFAULT_PAGE_SIZE = 30;
  assert.ok(limitAsked(worldWith([])) > DEFAULT_PAGE_SIZE, "the explicit limit must exceed the default page size");
});

test("MUTATION target: a listing that SATURATES the limit THROWS -- it may be truncated, and reading it "
  + "as the whole set would silently under-report what this firing examined", () => {
  const world = worldWith([]);
  const limit = limitAsked(world);
  for (let number = 1; number <= limit; number++) world.rows.set(number, fakeRow(world, number, { labels: [FLEET_GATED_SELECTOR.label] }));
  assert.throws(() => fleetGatedRows(), /may be truncated/i);
});

test("a listing one row under the limit is trusted as complete, at the boundary", () => {
  const world = worldWith([]);
  const limit = limitAsked(world);
  for (let number = 1; number < limit; number++) world.rows.set(number, fakeRow(world, number, { labels: [FLEET_GATED_SELECTOR.label] }));
  assert.equal(fleetGatedRows().length, limit - 1);
});

/** One firing with the open row #1768 in the fake code host's world, and the session in `status`; `allowance`, when given, is what the seat answers; returns the world and what the `herdr` stub recorded. */
function firingWithOpenRow(status: string, allowance?: (label: string) => string | null) {
  const world = worldWith([1768]);
  const herdrCalls: string[][] = [];
  const result = performFiring({ herdrRun: herdrStub(status, herdrCalls), now: () => FIRED_AT, ...(allowance && { allowance }) });
  return { world, herdrCalls, result };
}

/** A `herdrRun` stub that reports `SESSION` at `status` to `readAgents`, and records every call it sees. */
function herdrStub(status: string, calls: string[][]) {
  return (args: string[]) => {
    calls.push(args);
    if (args.join(" ") === "--session org workspace list") {
      return JSON.stringify({ result: { workspaces: [{ label: SESSION, agent_status: status }] } });
    }
    return "";
  };
}

test("performFiring posts the #914 comment AND wakes the session when rows are open", () => {
  const { world, herdrCalls, result } = firingWithOpenRow("idle");
  if (result.kind !== "woke") throw new Error(`expected "woke", got "${result.kind}"`);

  assert.match(result.comment, /examined 1 row/);
  assert.match(result.comment, /#1768/);

  assert.deepEqual(standingComments(world).map((comment) => comment.body), [result.comment], "the comment must actually be posted, not just computed, to #914, with the exact text");
  assert.deepEqual(world.rows.get(1768)!.comments, [], "the firing comments on the standing row and on no other");

  const wakeCall = herdrCalls.find((c) => c.some((a) => a.includes(wakeText([{ number: 1768 }]))));
  assert.ok(wakeCall, "the wake must carry wakeText's exact text (inside the addressed brief, #2344), not a paraphrase");
  assert.ok(herdrCalls.some((c) => c.includes(SESSION)), "the wake names the session it woke");
});

test("performFiring on an empty row list posts the comment and wakes nobody", () => {
  const world = worldWith([]);
  const herdrCalls: string[][] = [];
  const result = performFiring({ herdrRun: herdrStub("idle", herdrCalls), now: () => FIRED_AT });
  if (result.kind !== "quiet") throw new Error(`expected "quiet", got "${result.kind}"`);

  assert.match(result.comment, /examined 0 row/);
  assert.deepEqual(standingComments(world).map((comment) => comment.body), [result.comment], "the comment still posts");
  assert.deepEqual(herdrCalls, [], "no fleet-gated row means nothing is woken -- herdr is never touched");
});

/** One firing over one open row #1768 where the code host refuses `operation` with `error`: the world, what `herdr` was sent, and what the firing came to. */
function firingRefusing(operation: "openRowsCarryingLabel" | "commentOnIssue", error: string) {
  const world = worldWith([1768]);
  world.failures.set(operation, new Error(error));
  const herdrCalls: string[][] = [];
  const result = performFiring({ herdrRun: herdrStub("idle", herdrCalls), now: () => FIRED_AT });
  if (result.kind !== "cannot-ask") throw new Error(`expected "cannot-ask", got "${result.kind}"`);
  return { world, herdrCalls, message: result.message };
}

test("performFiring on a refused row-list read posts nothing and wakes nobody", () => {
  const { world, herdrCalls, message } = firingRefusing("openRowsCarryingLabel", "gh: authentication required");
  assert.match(message, /could not list fleet-gated rows/);
  assert.deepEqual(standingComments(world), [], "only the failed read is attempted -- never a comment on top of it");
  assert.deepEqual(herdrCalls, [], "a read that could not be asked wakes nobody");
});

test("performFiring on a refused #914 comment post also wakes nobody", () => {
  const { herdrCalls, message } = firingRefusing("commentOnIssue", "gh: 403 rate limited");
  assert.match(message, /could not post the examined-count comment/);
  assert.deepEqual(herdrCalls, [], "a comment that never landed must never be followed by a wake");
});

test("performFiring reports not-woken, without retracting the comment already posted, "
  + "when the session cannot be prompted", () => {
  // "working": promptable refuses before clearThenPrompt would ever run.
  const asked: string[] = [];
  const { world, herdrCalls, result } = firingWithOpenRow("working", (label) => { asked.push(label); return null; });
  if (result.kind !== "not-woken") throw new Error(`expected "not-woken", got "${result.kind}"`);

  assert.match(result.why, /is working/);
  assert.equal(standingComments(world).length, 1, "the comment already landed");
  assertNothingTyped(herdrCalls, "a session that cannot be prompted is never sent a clear or a prompt");
  assert.deepEqual(asked, [], "a seat that may not be prompted costs no herdr and transcript read (HEY-86)");
});

/** `herdrCalls` holds neither a `/clear` nor a prompt; `message` is what a failure says. */
function assertNothingTyped(herdrCalls: string[][], message: string): void {
  assert.ok(!herdrCalls.some((c) => c.includes("/clear") || c.includes("prompt")), message);
}

const PAUSE = { limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "You've hit your session limit" };
const SEAT_SPENT = `"${SESSION}" is out of usage allowance`;

testEach("HEY-86: an idle seat that is out of allowance is not-woken with the refusal, and nothing is typed", [
  { name: "the account is paused", allowance: () => pauseRefusal(PAUSE), why: pauseRefusal(PAUSE) },
  { name: "the seat alone is spent", allowance: (label: string) => (label === SESSION ? SEAT_SPENT : null), why: SEAT_SPENT },
], ({ allowance, why }) => {
  const { world, herdrCalls, result } = firingWithOpenRow("idle", allowance);
  if (result.kind !== "not-woken") throw new Error(`expected "not-woken", got "${result.kind}"`);

  assert.equal(result.why, why);
  assert.equal(standingComments(world).length, 1, "the #914 comment is posted once");
  assertNothingTyped(herdrCalls, "a seat out of allowance is sent neither a clear nor the order");
});

test("HEY-86: the #914 comment, posted before the seat is asked, does not claim a wake that may be refused", () => {
  const comment = examinedComment([{ number: 1768 }], FIRED_AT);
  assert.doesNotMatch(comment, /Waking/);
  assert.match(comment, new RegExp(`\\. \`${SESSION}\` is to be woken to work through them by row, if it can take a prompt\\.$`));
});

/** One firing with the production allowance read, over the state directory `dir` and an idle seat whose `agent get` answers `got`. */
function firingByDefault({ dir = stateDir(), got = "" }: { dir?: string; got?: string; } = {}) {
  worldWith([1768]);
  const herdrCalls: string[][] = [];
  const idle = herdrStub("idle", herdrCalls);
  const herdrRun = (args: string[]) => {
    const answered = idle(args);
    return args[3] === "get" ? got : answered;
  };
  const result = settlingPerformFiring({ herdrRun, stateDir: dir, now: () => FIRED_AT, sleep: noSettle });
  return { herdrCalls, result };
}

/** A state directory of its own, holding a pause on this account with the pause flag on when `paused`. */
function stateDir({ paused = false }: { paused?: boolean; } = {}): string {
  const dir = mkdtempSync(join(scratch, "state-"));
  if (!paused) return dir;
  writeFileSync(join(dir, CANARY_STATE_FILE), JSON.stringify(withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: true })));
  writeAccountLimits(join(dir, ACCOUNT_LIMIT_FILE), { [homedir()]: PAUSE });
  return dir;
}

test("HEY-86: by default the seat's own `agent get` is asked of the injected herdr, and an unreadable answer still wakes", () => {
  const { herdrCalls, result } = firingByDefault();
  assert.equal(result.kind, "woke");
  const gets = herdrCalls.filter((args) => args[3] === "get");
  assert.deepEqual(gets[0], ["--session", "org", "agent", "get", herdrAgentName(SESSION)]);
});

test("HEY-86: by default the pause recorded in the state directory refuses the wake", () => {
  const { herdrCalls, result } = firingByDefault({ dir: stateDir({ paused: true }) });
  if (result.kind !== "not-woken") throw new Error(`expected "not-woken", got "${result.kind}"`);
  assert.equal(result.why, pauseRefusal(PAUSE));
  assertNothingTyped(herdrCalls, "a paused account's seat is sent neither a clear nor the order");
});

/** A home directory whose transcript for the session `id` ends on the limit message. */
function limitedHome(id: string): string {
  const home = mkdtempSync(join(scratch, "home-"));
  const project = join(home, ".claude", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${id}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: "You've hit your session limit · resets 11am (UTC)" } })}\n`);
  return home;
}

/** Runs `body` with `$HOME` set to `home`, and puts the real one back. */
function withHome<T>(home: string, body: () => T): T {
  const real = process.env.HOME;
  try {
    process.env.HOME = home;
    return body();
  } finally {
    process.env.HOME = real;
  }
}

test("HEY-86: by default a seat whose own transcript ends on the limit message is not-woken", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const got = JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: id } } } });
  const { herdrCalls, result } = withHome(limitedHome(id), () => firingByDefault({ got }));
  if (result.kind !== "not-woken") throw new Error(`expected "not-woken", got "${result.kind}"`);
  assert.ok(result.why.startsWith(SEAT_SPENT), result.why);
  assertNothingTyped(herdrCalls, "a spent seat is sent neither a clear nor the order");
});

test("MUTATION target: performFiring reports not-woken, not woke, when the context clears but the order "
  + "itself is refused -- before this fix a `journalctl` read of `main` could show `WOKE orchestrator` "
  + "for a wake that never landed (reviewer-2 on PR #1844)", () => {
  const world = worldWith([1768]);
  const herdrRun = (args: string[]) => {
    if (args.join(" ") === "--session org workspace list") {
      return JSON.stringify({ result: { workspaces: [{ label: SESSION, agent_status: "idle" }] } });
    }
    // The clear (`/clear`, then `agent wait`) lands fine -- only the real order is refused below.
    if (args.includes("/clear") || args.includes("wait")) return "";
    if (args.includes("prompt")) throw new Error("herdr: agent unreachable");
    return "";
  };
  const result = performFiring({ herdrRun, now: () => FIRED_AT });
  if (result.kind !== "not-woken") throw new Error(`expected "not-woken", got "${result.kind}"`);

  assert.match(result.why, new RegExp(PROMPT_REFUSED_PREFIX));
  assert.equal(standingComments(world).length, 1, "the comment already landed");
});
