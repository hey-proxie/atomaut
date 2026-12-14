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
import { DEEP_QUEUE, EXIT, STANCE, directRecordPath, promptOrQueue, type Stance } from "./prompt-session.ts";
import { queueHandoff, readHandoffs } from "./wake/seat-reset.ts";

const scratch = mkdtempSync(join(tmpdir(), "prompt-session-allowance-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SPENT = "the account's Claude allowance is spent";
const SESSION = "11111111-2222-3333-4444-555555555555";
/** A delivery to a `reviewer-<n>` re-points its tree first, and the default seams are real git on the host's `~/reviews`. */
const FAKE_CHECKOUT = { git: () => `${"d".repeat(40)}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };

/** A state directory of its own, holding the queue a case writes. */
const stateDir = (): string => mkdtempSync(join(scratch, "state-"));

type Case = {
  label: string; status?: string; live?: boolean; stance?: Stance; dir?: string;
  allowance?: (label: string) => string | null;
  /** What herdr answers to `agent get`. */
  got?: string;
};

/** `result` typed nothing, recorded no direct delivery and left one order queued for `label`, saying `why`. */
function assertHeld(result: ReturnType<typeof send>, label: string, why: RegExp): void {
  assert.equal(result.code, EXIT.QUEUED, label);
  assert.deepEqual(result.prompts, [], `${label}: no prompt and no /clear`);
  assert.deepEqual(result.direct, [], `${label}: no direct record`);
  assert.deepEqual(result.queued, [label]);
  assert.match(result.stderr, why);
}

/** Sends the order `sent` describes over a herdr that records each call. */
function send(sent: Case) {
  const { label, status = "idle", live, stance = STANCE.ORDER, dir = stateDir(), allowance, got = "{}" } = sent;
  const path = join(dir, "queue");
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    return args[3] === "get" ? got : "";
  };
  const { code, stderr } = quietly(() => promptOrQueue({ run, label, text: "use the other branch", agents: [{ label, status }], path, stance, sender: "liaison", sleep: () => {}, contextRoot: scratch, checkout: FAKE_CHECKOUT, live, allowance }));
  const prompts = calls.filter((args) => args[2] === "agent" && args[3] === "prompt").map((args) => args[5]);
  return { code, stderr, calls, prompts, direct: linesOf(directRecordPath(path)), queued: existsSync(path) ? readHandoffs(path).map((entry) => entry.session) : [] };
}

const linesOf = (path: string): string[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);

/** Runs `body` with what it prints kept off the suite's output, and returns what it wrote on stderr. */
function quietly(body: () => number): { code: number; stderr: string; } {
  const written: string[] = [];
  const restore = [mute(process.stdout, () => {}), mute(process.stderr, (chunk) => written.push(chunk))];
  try {
    return { code: body(), stderr: written.join("") };
  } finally {
    restore.forEach((undo) => undo());
  }
}

/** Hands what `stream` would write to `keep` instead, until the returned function is called. */
function mute(stream: NodeJS.WriteStream, keep: (chunk: string) => void): () => void {
  const { write } = stream;
  Object.assign(stream, { write: (chunk: string) => { keep(chunk); return true; } });
  return () => { Object.assign(stream, { write }); };
}

/** A state directory whose account record holds a pause, or the text `record` in its place, with the pause `flag` on unless said. */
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
  return withHome(limitedHome(), body);
}

/** A home directory whose transcript for {@link SESSION} ends on the limit message. */
function limitedHome(): string {
  const home = mkdtempSync(join(scratch, "home-"));
  const project = join(home, ".claude", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${SESSION}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: "You've hit your session limit · resets 11am (UTC)" } })}\n`);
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

/** `label` is typed into once, by an order over the state directory `dir`. */
function assertTyped(label: string, dir: string): void {
  const result = send({ label, dir });
  assert.equal(result.code, EXIT.OK, label);
  assert.equal(result.prompts.length, 1, label);
}

test("by default a Codex reviewer is typed into during a pause, and so is every seat with the flag off", () => {
  assertTyped("reviewer-18", pausedDir());
  assertTyped("worker-11", pausedDir({ flag: false }));
});

test("an out-of-allowance order joins the queue as any order does: one too deep for it is refused and not typed, and a decision still queues", () => {
  const dir = stateDir();
  for (let held = 0; held < DEEP_QUEUE; held += 1) queueHandoff(join(dir, "queue"), { session: "worker-11", prompt: `held order ${held}` });
  const refused = send({ label: "worker-11", dir, allowance: () => SPENT });
  assert.equal(refused.code, EXIT.REFUSED);
  assert.deepEqual(refused.prompts, []);
  assert.equal(refused.queued.length, DEEP_QUEUE);
  const decision = send({ label: "worker-11", dir, stance: STANCE.DECISION, allowance: () => SPENT });
  assert.equal(decision.code, EXIT.QUEUED);
  assert.equal(decision.queued.length, DEEP_QUEUE + 1);
});
