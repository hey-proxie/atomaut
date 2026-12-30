/**
 * HEY-79: `prompt:session` asks the usage allowance before it types. An order typed into a seat that is out of allowance is answered with the limit
 * message and offered to nobody again, so it is queued for the liaison, and refused for any other seat, instead. The real `promptOrQueue` is driven over a recording herdr and a temp state directory,
 * which is also where the default read finds the account's pause: no case reads the host's.
 *
 * `prompt-session.ts` reads the project's declaration when it is imported: the test runner lays a fixture host before this file loads (HEY-74).
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { promptOrQueue } from "../prompt-session/deliver-or-queue.ts";
import { EXIT } from "../prompt-session/exit-codes.ts";
import { directRecordPath } from "../prompt-session/order-records.ts";
import { DEEP_QUEUE } from "../prompt-session/queue-depth-refusals.ts";
import { STANCE } from "../prompt-session/stance-declaration.ts";
import { queueHandoff, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { limitedHome, withHome, writePause } from "../wake/allowance-fixture.ts";
import type { Case, ChunkSink, ExitCodeBody, QuietRun, Unmute } from "./prompt-session-allowance.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "prompt-session-allowance-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SPENT = "the account's Claude allowance is spent";
const SESSION = "11111111-2222-3333-4444-555555555555";
/** A delivery to a `reviewer-<n>` re-points its tree first, and the default seams are real git on the host's `~/reviews`. */
const FAKE_CHECKOUT = { git: () => `${"d".repeat(40)}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };

/** A state directory of its own, holding the queue a case writes. */
const stateDirectory = (): string => mkdtempSync(join(scratch, "state-"));

/** `result` typed nothing, recorded no direct delivery and left one order queued for the liaison, saying `why`. */
function assertHeld(result: ReturnType<typeof send>, why: RegExp): void {
  assert.equal(result.code, EXIT.QUEUED);
  assert.deepEqual(result.prompts, [], "no prompt and no /clear");
  assert.deepEqual(result.direct, [], "no direct record");
  assert.deepEqual(result.queued, ["liaison"]);
  assert.match(result.stderr, why);
}

/** `result` typed nothing, recorded no direct delivery and queued nothing, and told the sender the order was not sent, saying `why`. */
function assertRefused(result: ReturnType<typeof send>, why: RegExp): void {
  assert.equal(result.code, EXIT.REFUSED);
  assert.deepEqual([result.prompts, result.direct, result.queued], [[], [], []], "no prompt, no direct record, nothing queued");
  assert.match(result.stderr, why);
  assert.match(result.stderr, /THIS ORDER WAS NOT SENT/);
}

/** Sends the order `sent` describes over a herdr that records each call. */
function send(sent: Case) {
  const { label, status = "idle", live, stance = STANCE.ORDER, dir: directory = stateDirectory(), allowance, got = "{}" } = sent;
  const path = join(directory, "queue");
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    return arguments_[3] === "get" ? got : "";
  };
  const { code, stderr } = quietly(() => promptOrQueue({ run, label, text: "use the other branch", agents: [{ label, status }], path, stance, sender: "liaison", sleep: () => {}, contextRoot: scratch, checkout: FAKE_CHECKOUT, live, allowance }));
  const prompts = calls.filter((arguments_) => arguments_[2] === "agent" && arguments_[3] === "prompt").map((arguments_) => arguments_[5]);
  return { code, stderr, calls, prompts, direct: linesOf(directRecordPath(path)), queued: existsSync(path) ? readHandoffs(path).map((entry) => entry.session) : [] };
}

const linesOf = (path: string): string[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);

/** Runs `body` with what it prints kept off the suite's output, and returns what it wrote on stderr. */
function quietly(body: ExitCodeBody): QuietRun {
  const written: string[] = [];
  const restore = [mute(process.stdout, () => {}), mute(process.stderr, (chunk) => { written.push(chunk); })];
  try {
    return { code: body(), stderr: written.join("") };
  } finally {
    for (const undo of restore) undo();
  }
}

/** Hands what `stream` would write to `keep` instead, until the returned function is called. */
function mute(stream: NodeJS.WriteStream, keep: ChunkSink): Unmute {
  const { write } = stream;
  Object.assign(stream, { write: (chunk: string) => { keep(chunk); return true; } });
  return () => { Object.assign(stream, { write }); };
}

/** A state directory holding what {@link writePause} writes under `options`. */
function pausedDirectory(options: Parameters<typeof writePause>[1] = {}): string {
  const directory = stateDirectory();
  writePause(directory, options);
  return directory;
}

test("an order to an idle seat that is out of allowance is not typed: queued with the reason for the liaison, refused with it for another seat", () => {
  assertHeld(send({ label: "liaison", allowance: () => SPENT }), new RegExp(SPENT));
  assertRefused(send({ label: "ceo", allowance: () => SPENT }), new RegExp(SPENT));
});

test("a live order to a working liaison that is out of allowance is queued the same way", () => {
  assertHeld(send({ label: "liaison", status: "working", live: true, allowance: () => SPENT }), new RegExp(SPENT));
});

test("an order to an idle seat with allowance is typed as before", () => {
  const result = send({ label: "worker-11", allowance: () => null });
  assert.equal(result.code, EXIT.OK);
  assert.equal(result.prompts.length, 1);
  assert.deepEqual(result.queued, []);
});

test("a busy seat that is not live, and an FYI held for a lead seat, never ask the allowance", () => {
  const asked: string[] = [];
  const allowance = (label: string) => { asked.push(label); return null; };
  assert.equal(send({ label: "worker-11", status: "working", allowance }).code, EXIT.REFUSED);
  assert.equal(send({ label: "liaison", status: "working", allowance }).code, EXIT.QUEUED);
  assert.equal(send({ label: "liaison", stance: STANCE.FYI, allowance }).code, EXIT.QUEUED);
  assert.equal(send({ label: "ceo", stance: STANCE.FYI, allowance }).code, EXIT.REFUSED);
  assert.deepEqual(asked, []);
});

test("by default the seat's own `agent get` is asked before anything is typed", () => {
  const result = send({ label: "worker-11" });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.calls.map((arguments_) => arguments_.slice(2, 4)), [["agent", "get"], ["agent", "prompt"]]);
});

test("by default a seat whose own transcript ends on the limit message is not typed into", () => {
  const got = JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: SESSION } } } });
  const home = limitedHome(mkdtempSync(join(scratch, "home-")), SESSION);
  withHome(home, () => assertRefused(send({ label: "worker-11", got }), /"worker-11" is out of usage allowance/));
});

test("by default the pause recorded beside the queue holds an order for any Claude seat", () => {
  assertRefused(send({ label: "worker-11", dir: pausedDirectory() }), /allowance is spent on "ceo"/);
  assertHeld(send({ label: "liaison", status: "working", live: true, dir: pausedDirectory() }), /allowance is spent on "ceo"/);
});

test("by default a record that cannot be read holds the order", () => {
  assertRefused(send({ label: "worker-11", dir: pausedDirectory({ record: "{ not json" }) }), /account-limit\.json cannot be read/);
});

/** `label` is typed into once, by an order over the state directory `directory`. */
function assertTyped(label: string, directory: string): void {
  const result = send({ label, dir: directory });
  assert.equal(result.code, EXIT.OK, label);
  assert.equal(result.prompts.length, 1, label);
}

test("by default a Codex reviewer is typed into during a pause, and so is every seat with the flag off", () => {
  assertTyped("reviewer-18", pausedDirectory());
  assertTyped("worker-11", pausedDirectory({ flag: false }));
});

test("an out-of-allowance order joins the queue as any order does: one too deep for it is refused and not typed, and a decision still queues", () => {
  const directory = stateDirectory();
  for (let held = 0; held < DEEP_QUEUE; held += 1) queueHandoff(join(directory, "queue"), { session: "liaison", prompt: `held order ${held}` });
  const refused = send({ label: "liaison", dir: directory, allowance: () => SPENT });
  assert.equal(refused.code, EXIT.REFUSED);
  assert.deepEqual(refused.prompts, []);
  assert.equal(refused.queued.length, DEEP_QUEUE);
  const decision = send({ label: "liaison", dir: directory, stance: STANCE.DECISION, allowance: () => SPENT });
  assert.equal(decision.code, EXIT.QUEUED);
  assert.equal(decision.queued.length, DEEP_QUEUE + 1);
});
