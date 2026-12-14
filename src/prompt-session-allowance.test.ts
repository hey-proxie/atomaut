/**
 * HEY-79: `prompt:session` asks the usage allowance before it types. An order typed into a seat that is out of allowance is answered with the limit
 * message and offered to nobody again, so it is queued instead. The real `promptOrQueue` is driven over a recording herdr and a temp state directory,
 * which is also where the default read finds the account's pause: no case reads the host's.
 *
 * `prompt-session.ts` reads the project's declaration when it is imported: the test runner lays a fixture host before this file loads (HEY-74).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, writeAccountLimits } from "./account-limit.ts";
import { withMachineryFlag } from "./org-health.ts";
import { CANARY_STATE_FILE } from "./org-health/claim-and-tick-readings.ts";
import { emptyCanaryState } from "./org-health/fleet-build-readings.ts";
import { EXIT, STANCE, directRecordPath, promptOrQueue, type Stance } from "./prompt-session.ts";
import { readHandoffs } from "./wake/seat-reset.ts";

const scratch = mkdtempSync(join(tmpdir(), "prompt-session-allowance-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SPENT = "the account's Claude allowance is spent";
const SESSION = "11111111-2222-3333-4444-555555555555";

/** A state directory of its own, holding the queue a case writes. */
const stateDir = (): string => mkdtempSync(join(scratch, "state-"));

type Case = {
  label: string; status?: string; live?: boolean; stance?: Stance; dir?: string;
  allowance?: (label: string) => string | null;
  /** What herdr answers to `agent get`. */
  got?: string;
};

/** One order for `label`, over a herdr that records each call. */
function send({ label, status = "idle", live, stance = STANCE.ORDER, dir = stateDir(), allowance, got = "{}" }: Case) {
  const path = join(dir, "queue");
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    return args[3] === "get" ? got : "";
  };
  const { code, stderr } = quietly(() => promptOrQueue({ run, label, text: "use the other branch", agents: [{ label, status }], path, stance, sender: "liaison", sleep: () => {}, contextRoot: scratch, live, allowance }));
  const prompts = calls.filter((args) => args[2] === "agent" && args[3] === "prompt").map((args) => args[5]);
  const direct = existsSync(directRecordPath(path)) ? readFileSync(directRecordPath(path), "utf8").split("\n").filter(Boolean) : [];
  return { code, stderr, calls, prompts, direct, queued: existsSync(path) ? readHandoffs(path).map((entry) => entry.session) : [] };
}

/** Runs `body` with what it prints kept off the suite's output, and returns what it wrote on stderr. */
function quietly(body: () => number): { code: number; stderr: string; } {
  const out = process.stdout.write;
  const err = process.stderr.write;
  let stderr = "";
  process.stdout.write = (() => true) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string) => { stderr += chunk; return true; }) as typeof process.stderr.write;
  try {
    return { code: body(), stderr };
  } finally {
    process.stdout.write = out;
    process.stderr.write = err;
  }
}

/** A state directory whose account record holds a pause, with the flag on or off. */
function pausedDir({ flag = true, record }: { flag?: boolean; record?: string; } = {}): string {
  const dir = stateDir();
  writeFileSync(join(dir, CANARY_STATE_FILE), JSON.stringify(withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: flag })));
  const path = join(dir, ACCOUNT_LIMIT_FILE);
  if (record === undefined) writeAccountLimits(path, { [homedir()]: { limitedUntil: Date.now() + 3_600_000, seenOn: "ceo", text: "You've hit your session limit" } });
  else writeFileSync(path, record);
  return dir;
}

/** Runs `body` with `$HOME` holding a transcript for {@link SESSION} whose last word is a limit message that has not reset. */
function withLimitedTranscript<T>(body: () => T): T {
  const home = mkdtempSync(join(scratch, "home-"));
  const project = join(home, ".claude", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${SESSION}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: "You've hit your session limit · resets 11am (UTC)" } })}\n`);
  const realHome = process.env.HOME;
  process.env.HOME = home;
  try {
    return body();
  } finally {
    process.env.HOME = realHome;
  }
}

/** `result` typed nothing, recorded no direct delivery and left one order queued for `label`, saying `why`. */
function assertHeld(result: ReturnType<typeof send>, label: string, why: RegExp): void {
  assert.equal(result.code, EXIT.QUEUED, label);
  assert.deepEqual(result.prompts, [], `${label}: no prompt and no /clear`);
  assert.deepEqual(result.direct, [], `${label}: no direct record`);
  assert.deepEqual(result.queued, [label]);
  assert.match(result.stderr, why);
}

test("an order to an idle seat that is out of allowance is queued with the reason, and nothing is typed", () => {
  assertHeld(send({ label: "ceo", allowance: () => SPENT }), "ceo", new RegExp(SPENT));
});

test("a live order to a working liaison that is out of allowance is queued the same way", () => {
  assertHeld(send({ label: "liaison", status: "working", live: true, allowance: () => SPENT }), "liaison", new RegExp(SPENT));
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
  assert.equal(send({ label: "worker-11", status: "working", allowance }).code, EXIT.QUEUED);
  assert.equal(send({ label: "liaison", status: "working", allowance }).code, EXIT.QUEUED);
  assert.equal(send({ label: "ceo", stance: STANCE.FYI, allowance }).code, EXIT.QUEUED);
  assert.deepEqual(asked, []);
});

test("by default the seat's own `agent get` is asked before anything is typed", () => {
  const result = send({ label: "worker-11" });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.calls.map((args) => args.slice(2, 4)), [["agent", "get"], ["agent", "prompt"]]);
});

test("by default a seat whose own transcript ends on the limit message is queued", () => {
  const got = JSON.stringify({ result: { agent: { agent: "claude", agent_session: { value: SESSION } } } });
  withLimitedTranscript(() => assertHeld(send({ label: "worker-11", got }), "worker-11", /"worker-11" is out of usage allowance/));
});

test("by default the pause recorded beside the queue holds an order for any Claude seat", () => {
  assertHeld(send({ label: "worker-11", dir: pausedDir() }), "worker-11", /allowance is spent on "ceo"/);
  assertHeld(send({ label: "liaison", status: "working", live: true, dir: pausedDir() }), "liaison", /allowance is spent on "ceo"/);
});

test("by default a record that cannot be read holds the order", () => {
  assertHeld(send({ label: "worker-11", dir: pausedDir({ record: "{ not json" }) }), "worker-11", /account-limit\.json cannot be read/);
});

test("by default a Codex reviewer is typed into during a pause, and so is every seat with the flag off", () => {
  for (const [label, dir] of [["reviewer-18", pausedDir()], ["worker-11", pausedDir({ flag: false })]]) {
    const result = send({ label, dir });
    assert.equal(result.code, EXIT.OK, label);
    assert.equal(result.prompts.length, 1, label);
  }
});
