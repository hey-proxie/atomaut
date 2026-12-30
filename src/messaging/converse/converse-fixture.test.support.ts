/**
 * Shared fixture for the converse tests: a run over a real ledger and a queue file, the fake queue port, the recording of what the chairman is told, and the two
 * case kits the subjects register their tests with. The real queue is loaded here once, when the project declares it; otherwise its tests are skipped.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test as skippableTest } from "node:test";

import { createConverse, FALLBACK_RECIPIENT, RECIPIENT } from "../converse.ts";
import type { QueuePort } from "../converse.types.ts";
import { createInbound } from "../inbound.ts";
import type { Handled } from "../inbound.types.ts";
import { createLedger, readLedgerLines } from "../ledger/ledger.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import type { Accepted, CaseKit, Converse, Delivery, JsConverse, LedgerLine, OrderWrite, PromptOrder, QueuedEntry, QueueOrder, RealLoad, RealModules, Roster, RunOptions, Send, TestBody, Thunk, Wiring } from "./converse-fixture.test.support.types.ts";

/** The real queue reads the project's declaration at import, so ATOMAUT_HOST is set BEFORE the first import, once, for this process. */
const HOST_FILE = join(homedir(), "repos", "a11y-witness", ".agent-org", "host.json");
if (!process.env.ATOMAUT_HOST && existsSync(HOST_FILE)) process.env.ATOMAUT_HOST = HOST_FILE;

export const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
export const OTHER_CHAIRMAN = Object.freeze({ userId: 4243, chatId: 4243 });
/**
 * The liaison and ceo are working by default: `promptOrQueue` types into a seat between tasks; for one that is not, it queues for the liaison and refuses for any other. Every case written for the queue keeps a busy liaison.
 * `CEO_FREE` is the same roster with a ceo that can be typed into, which is the only way an order reaches it.
 * `IDLE_ROSTER` is the roster the direct-delivery cases name.
 */
export const ROSTER: Roster = [{ label: "liaison", status: "working" }, { label: "ceo", status: "working" }, { label: "worker-7", status: "idle" }, { label: "reviewer-3", status: "idle" }];
export const IDLE_ROSTER: Roster = ROSTER.map((agent) => ({ ...agent, status: "idle" }));
export const CEO_FREE: Roster = ROSTER.map((agent) => (agent.label === FALLBACK_RECIPIENT ? { ...agent, status: "idle" } : agent));
export const WITHOUT_LIAISON: Roster = CEO_FREE.filter((agent) => agent.label !== RECIPIENT);
export const DEEP = 10;
export const START = Date.parse("2026-10-02T10:00:00Z");

export const scratch = mkdtempSync(join(tmpdir(), "messaging-converse-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const runCounter = { next: 0 };

/**
 * The real queue's modules, or why they would not load here. A skip that fires always would be a check that never runs.
 */
async function loadReal(): Promise<RealLoad> {
  try {
    const [identity, stances, depth, delivery, queueing, codes, wake] = await Promise.all([
      import("../../prompt-session/sender-identity.ts"), import("../../prompt-session/stance-declaration.ts"), import("../../prompt-session/queue-depth-refusals.ts"),
      import("../../prompt-session/deliver-or-queue.ts"), import("../../prompt-session/queue-order.ts"), import("../../prompt-session/exit-codes.ts"), import("../../ticket-mode/seat-prompt/handoff-queue.ts")]);
    return { port: { session: { ...identity, ...stances, ...depth, ...delivery, ...queueing, ...codes }, wake } };
  } catch (error) {
    return { reason: `the real queue cannot load here: ${messageOf(error).split("\n", 1)[0]}` };
  }
}

function messageOf(error: unknown): string {
  return Error.isError(error) ? error.message : String(error);
}

export const real = await loadReal();
/** Why the real queue's tests are skipped here, or false when it loaded. */
export const skipReason = "reason" in real ? real.reason : false;

/** The real modules, for a test that runs only when they loaded: a skipped test never asks. */
export function realModules(): RealModules {
  if ("reason" in real) throw new TypeError(real.reason);
  return real.port;
}

/**
 * The real `promptOrQueue`'s herdr, recording what it is told to type (`herdr --session org agent prompt <label> <text>`) and answering nothing else. A standing seat is cleared first, by a `/clear` typed the same way: that is the window being prepared, not the order, so it is not recorded.
 * @param commandArguments the herdr command the port runs: its third to sixth entries are `agent`, `prompt`, the label and the text
 */
export const recordingHerdr = (commandArguments: string[]) => {
  if (commandArguments[2] === "agent" && commandArguments[3] === "prompt" && !commandArguments[5].startsWith("/")) delivered.push({ label: commandArguments[4], text: commandArguments[5] });
  return "";
};
/** A delivery to a `reviewer-<n>` re-points its tree first; the liaison and ceo are not reviewers, and the seam is still given so no git call is ever made here. */
const FAKE_CHECKOUT = { git: () => `${"d".repeat(40)}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };

const EXIT = { OK: 0, REFUSED: 1, QUEUED: 2 };
export const NOT_QUEUED_PREFIX = "NOT PROMPTED, AND NOT QUEUED: ";
/** What either port TYPED into a seat (an idle one), in order: the real port's herdr is `recordingHerdr`, the fake's `promptOrQueue` writes here. `harness` empties it. */
export const delivered: Delivery[] = [];
const STANCE: QueuePort["STANCE"] = { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" };

/** The fake queue port: what `queueOrLose` does that the module relies on, and nothing more. */
export const fakeQueue = {
  EXIT,
  NOT_QUEUED_PREFIX,
  run: (): string => "",
  /**
   * `prompt:session`'s `promptOrQueue`, reduced to its two branches: an idle (or done) seat is typed into, anything else goes to `queueOrLose`.
   * @param order the order to deliver: the session's label, the text, the sender and the roster
   */
  promptOrQueue(order: PromptOrder): number {
    const seat = order.agents?.find((agent) => agent.label === order.label);
    if (seat && ["idle", "done"].includes(seat.status)) {
      delivered.push({ label: order.label, text: fakeQueue.attributed(order.text, order.sender) });
      return EXIT.OK;
    }
    return fakeQueue.queueOrLose({ ...order, why: seat ? `"${order.label}" is ${seat.status}` : `no session named "${order.label}"` });
  },
  STANCE,
  attributed: (text: string, sender: string | null): string => `Sent to you by \`${sender}\`:\n\n${text}`,
  handoffId: (session: string, prompt: string): string => `handoff/${session}/${createHash("sha256").update(prompt).digest("hex").slice(0, 8)}`,
  readHandoffs: (path: string) => entries(path),
  queueOrLose(order: QueueOrder): number {
    if (!order.agents?.some((agent) => agent.label === order.label)) return refuseUnknownSession(order.label);
    if (order.label !== RECIPIENT) return refuseUndeliverable(order.label, order.text);
    const waiting = entries(order.path).filter((entry) => entry.session === order.label).length;
    if (waiting >= DEEP) return refuseDeepQueue(order.label, waiting, order.text);
    appendOrder({ path: order.path, label: order.label, text: order.text, sender: order.sender ?? null });
    process.stderr.write("QUEUED\n");
    return EXIT.QUEUED;
  },
};

function refuseUnknownSession(label: string): number {
  process.stderr.write(`${NOT_QUEUED_PREFIX}no session named "${label}". Fix the name and run it again.\n`);
  return EXIT.REFUSED;
}

function refuseUndeliverable(label: string, text: string): number {
  process.stderr.write(`${NOT_QUEUED_PREFIX}"${label}" is working. THIS ORDER WAS NOT SENT.\nYOUR ORDER, UNCHANGED:\n${text}\n`);
  return EXIT.REFUSED;
}

function refuseDeepQueue(label: string, waiting: number, text: string): number {
  process.stderr.write(`${NOT_QUEUED_PREFIX}"${label}" already has ${waiting} order(s) waiting.\nYOUR REPORT, UNCHANGED:\n${text}\n`);
  return EXIT.REFUSED;
}

function appendOrder({ path, label, text, sender }: OrderWrite): void {
  const prompt = fakeQueue.attributed(text, sender);
  appendFileSync(path, `${JSON.stringify({ id: fakeQueue.handoffId(label, prompt), session: label, prompt, queuedAt: START, decision: false })}\n`);
}

/** What a chairman must never read in what he is told: the queue's vocabulary, a handoff, a path, an error class, or a session he does not know by name. */
export const INTERNAL = /NOT PROMPTED|NOT QUEUED|queue|handoff|\.ts|[/\\]|Error|\b(worker|reviewer)-\d+|\bwork:tick\b|prompt:session/i;

export function plain(text: string) {
  assert.ok(!INTERNAL.test(text), `plain words, no internal text: ${JSON.stringify(text)}`);
  const names = text.match(/\b(liaison|ceo|orchestrator|product-manager|engineer|worker|reviewer)\b/g) ?? [];
  assert.ok(names.every((name) => name === RECIPIENT || name === FALLBACK_RECIPIENT), `only the two sessions he knows by name: ${names}`);
}

/**
 * @param path the queue file to add to
 * @param count how many orders the queue already holds for the session
 * @param session the session the orders are for, the liaison unless said
 */
export function fillQueue(path: string, count: number, session: string = RECIPIENT) {
  for (let index = 0; index < count; index += 1) queueEarlierOrder(path, session, `earlier order ${index}`);
}

function queueEarlierOrder(path: string, session: string, prompt: string) {
  const id = `handoff/${session}/${createHash("sha256").update(prompt).digest("hex").slice(0, 8)}`;
  appendFileSync(path, `${JSON.stringify({ id, session, prompt, queuedAt: START - 60_000, decision: false })}\n`);
}

/**
 * @param id the update's number; the message gets 100 plus it
 * @param more message fields that replace the defaults, such as the text
 */
export function chairmanUpdate(id: number, more: Record<string, unknown> = {}) {
  return { update_id: id, message: { message_id: 100 + id, from: { id: CHAIRMAN.userId }, chat: { id: CHAIRMAN.chatId, type: "private" }, text: "why did the merge queue stall?", ...more } };
}

/**
 * @param lines the ledger's lines
 * @returns the converse line of the run's ledger: the one the module wrote for the message
 */
export function converseLineOf(lines: LedgerLine[]): LedgerLine {
  const line = lines.find((candidate) => candidate.origin === "converse");
  if (line === undefined) throw new TypeError("the ledger holds no converse line");
  return line;
}

/**
 * @param queue the queue port the cases drive
 * @param label the group's name, `fake` or `real`
 * @param skip the reason the real queue cannot load, or false. It is on each test and not on the `describe()` that holds them, because rstest's shim refuses a `describe()`
 * option by name (a dropped `{ skip }` would RUN what node:test skips).
 */
export function kitFor(queue: QueuePort, label: string, skip: string | false): CaseKit {
  const test = (name: string, body: TestBody) => skippableTest(name, { skip }, body);
  const ready = (more: RunOptions = {}) => harness({ queue, ...more });
  return { test, ready, queue, label };
}

/**
 * One run: an inbound over a real ledger, the module over a queue file, a fake provider as the chairman's phone. `queue` undefined is the REAL port, and `live` and `until` are the module's.
 * @param options the run's settings, each optional
 * @param options.queue the queue port; undefined is the REAL port
 * @param options.roster the seats the agents() call reports
 * @param options.send how the chairman's phone is written to, the fake provider by default
 * @param options.live the sessions typed into while working (HEY-69)
 * @param options.until the signal that tells the module when to give up
 */
export function harness(options: RunOptions = {}) {
  const { queuePath, ledgerPath } = freshRun();
  const provider = createFakeProvider();
  const clock = { at: START };
  const ledger = createLedger({ path: ledgerPath, now: () => (clock.at += 1000) });
  const events: string[] = [];
  const { converse, accept, said } = converseOver({ queuePath, ledger, clock, events, provider, options });
  return { queuePath, provider, clock, events, said, converse, accept, ledgerLines: () => readLedgerLines(ledgerPath), queued: () => entries(queuePath), delivered: () => [...delivered] };
}

/** Where a run's ledger and queue file are: a directory of its own, and nothing delivered yet. */
function freshRun() {
  runCounter.next += 1;
  const directory = join(scratch, `run-${runCounter.next}`);
  delivered.length = 0;
  return { ledgerPath: join(directory, "ledger.jsonl"), queuePath: join(directory, "queue") };
}

function converseOver({ queuePath, ledger, clock, events, provider, options }: Wiring) {
  const { queue, roster = ROSTER, send, live, until } = options;
  const inbound = createInbound({ ledger, chairman: CHAIRMAN });
  const said = recordingQueue(queue, events);
  const tellChairman: Send = send ?? ((message) => provider.send(message));
  const converse = createConverse({ chairman: CHAIRMAN, queuePath, ledger, send: recordingSend(events, tellChairman), agents: () => roster, now: () => clock.at, queue: said.port, live, until });
  return { converse: converseFromJs(converse), accept: (update: unknown) => acceptedFrom(inbound, update), said: said.words };
}

function recordingSend(events: string[], tellChairman: Send): Send {
  return (message) => { events.push(`send: ${message.text}`); return tellChairman(message); };
}

/**
 * @param converse the object `createConverse` returned
 * @returns the same object as a JavaScript caller reaches it: the compiler does not check what such a caller passes, and the refusals the tests name are the runtime's own
 */
function converseFromJs(converse: Converse): JsConverse {
  return converse;
}

function acceptedFrom(inbound: ReturnType<typeof createInbound>, update: unknown): Accepted {
  const action = inbound.handle(update);
  assert.equal(action.action, "forward", `the fixture update must be forwarded by the inbound core (it said ${action.action})`);
  return acceptedOf(action);
}

/**
 * @param action the value the inbound core returned
 * @returns the accepted value of a forwarded action, and `undefined` for any other action: what a `.accepted` read gives
 */
export function acceptedIfAny(action: Handled): Accepted | undefined {
  return action.action === "forward" ? action.accepted : undefined;
}

export function acceptedOf(action: Handled): Accepted {
  if (action.action !== "forward") throw new TypeError(`not forwarded: ${action.action}`);
  return action.accepted;
}

/** One order in a queue file, as `appendOrder` writes it. */
/**
 * @param path the queue file to read
 * @returns the entries the queue file holds
 */
export function entries(path: string): QueuedEntry[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

/**
 * The queue, watched: what it printed on its own stderr is read HERE, independently of the module, so "sent unchanged" compares the chairman's phone with the queue's
 * own words and not with the module's idea of them.
 * @param queue the port to watch; undefined is the module's default real port, which is not watched
 * @param events the list each dispatch is appended to
 */
function recordingQueue(queue: QueuePort | undefined, events: string[]) {
  const watch = stderrWatch();
  if (queue === undefined) return { port: undefined, words: watch.words };
  const inner = queue;
  const port: QueuePort = { ...inner, promptOrQueue: (order) => { events.push("dispatch"); return watch.during(() => inner.promptOrQueue(order)); } };
  return { port, words: watch.words };
}

/** Holds what the queue printed during the last dispatch, and writes it through the real stderr once the dispatch is over. */
function stderrWatch() {
  let words = "";
  return {
    words: () => words,
    during<T>(order: Thunk<T>): T {
      const original = process.stderr.write;
      words = "";
      process.stderr.write = (chunk: string | Uint8Array) => { words += String(chunk); return true; };
      return thenReplayStderr(order, original, () => words);
    },
  };
}

/** Runs `order`, then puts `original` back and writes through it what `heard` says was printed meanwhile. */
function thenReplayStderr<T>(order: Thunk<T>, original: typeof process.stderr.write, heard: Thunk<string>): T {
  try {
    return order();
  } finally {
    process.stderr.write = original;
    process.stderr.write(heard());
  }
}

/** The port the real-queue cases drive: the real modules' functions over the recording herdr, or the fake when the real queue does not load. */
export const realQueue = realPort() ?? fakeQueue;

function realPort() {
  if (!("port" in real)) return null;
  const { session, wake } = real.port;
  return {
    promptOrQueue: session.promptOrQueue, run: recordingHerdr, NOT_QUEUED_PREFIX: session.NOT_QUEUED_PREFIX, attributed: session.attributed, EXIT: session.EXIT, STANCE: session.STANCE,
    handoffId: wake.handoffId, readHandoffs: wake.readHandoffs, delivery: { sleep: () => {}, checkout: FAKE_CHECKOUT, contextRoot: scratch }, realPort: true,
  };
}
