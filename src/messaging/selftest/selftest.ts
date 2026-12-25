#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: messaging:selftest -- send ONE synthetic inbound through the chairman's path (listen, queue, seat, back) and judge the result.

import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { gitIn, liveToolVersion } from "../../lib/tool-version.ts";
import { ACKNOWLEDGEMENT, FALLBACK_RECIPIENT, RECIPIENT, createConverse, realQueue } from "../converse.ts";
import type { QueuePort } from "../converse.ts";
import { createInbound } from "../inbound.ts";
import { createLedger, describeError } from "../ledger/ledger.ts";
import { RETRY_AFTER_MS, TAKEN_WITHIN_MS, readState, selftestPaths } from "./selftest-state.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";

export const EXIT = Object.freeze({ ok: 0, red: 1, refused: 2, degraded: 3 });
const POLL_MS = 5000;

export { RETRY_AFTER_MS, SELFTEST_LEDGER_FILE, SELFTEST_STATE_FILE, TAKEN_WITHIN_MS, readState, selftestPaths, worthAChild } from "./selftest-state.ts";

/**
 * Paths whose change in a release makes the chairman's path worth walking again: the messaging code, the queue's writer (`prompt-session`) and its reader (`wake`, whose tick drains
 * the queue, so the "seat" stage depends on it), the roster's readers. Tests do not ship, so they do not count. `wake` is the wide one: measured with `git diff --name-only` over the
 * 12 release intervals v0.46.1 to v0.49.2, it changed in 3 and the narrower four paths in 2 (the 3 share one), so it costs one extra seat turn in about twelve releases.
 * A PATTERN AND NOT A LIST OF FILE NAMES, because `converse.test.mjs` scans this directory for any non-comment line that names the queue's modules, and this is data about a diff, not a path to a worker.
 */
export const MESSAGING_PATH = /^src\/(messaging\/|(sessions\/prompt-session|wake|agents\/herdr-agents|project\/project-roles)\.ts$)/;
const TEST_FILE = /\.test\.(mjs|ts)$/;

/** Ids no real chairman has to share: the self-test pairs with nobody, it only has to match ITSELF. */
const SYNTHETIC_CHAIRMAN = Object.freeze({ userId: 1, chatId: 1 });

/** `ok` null is "not reached". */
type Stage = { name: string; ok: boolean | null; note: string };

type CommandDependencies = {
  home?: string; now?: () => number; out?: (line: string) => void; err?: (line: string) => void; sleep?: (ms: number) => Promise<void>; queue?: QueuePort;
  agents?: () => { label: string; status: string; }[] | null;
};

/**
 * Runs the self-test, or the work tick's call with `--tick`, and returns the exit code. It catches everything it throws, so the bottom-of-file caller has no
 * rejection to leave unhandled. It is not awaited at top level: `realQueue()` loads modules with `import()`, and a cycle back to this file made such an await wait on itself and exit 13.
 * @param argv the command-line arguments after the script name: `--tick` or nothing
 * @param options the ports and the output, all optional
 * @param options.home the home directory the ledger and state are under
 * @param options.now returns the current time in ms
 * @param options.out receives each line of output
 * @param options.err receives the error text
 * @param options.sleep waits between polls of the queue
 * @param options.queue the queue port, the real one when left out
 * @param options.agents returns the seats' labels and statuses, or null when the roster cannot be read
 */
export async function main(argv: string[], { home = homedir(), now = Date.now, out = console.log, err = console.error, sleep, queue, agents }: CommandDependencies = {}): Promise<number> {
  try {
    return await runSelftest(argv, { home, now, out, sleep, queue, agents });
  } catch (error) {
    err(`messaging:selftest: ${describeError(error)}`);
    return EXIT.refused;
  }
}

async function runSelftest(argv: string[], { out, sleep, ...ports }: Required<Pick<CommandDependencies, "home" | "now" | "out">> & CommandDependencies): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { tick: { type: "boolean" } } });
  if (values.tick) {
    out(JSON.stringify(await tickSelftest(ports)));
    return EXIT.ok;
  }
  const reading = await sendSelftest(ports);
  const verdict = await judgeWaiting(reading, { now: ports.now, sleep });
  for (const text of formatReading(verdict, reading)) out(text);
  return { pass: EXIT.ok, degraded: EXIT.degraded, red: EXIT.red, pending: EXIT.red }[verdict.result];
}

/**
 * Send one synthetic update through the real path and return what happened, unjudged. `queue`, `agents` and `recorder` are for a test; left out they are the real queue, herdr's roster and
 * a fresh recorder. **Any other key in `deps` (a provider under any name) is not read.** Every other test of the path ran against fakes, which could not see a refused seat.
 * Its lines go to `selftest-ledger.jsonl` beside the chairman's, so `measure.mjs` (which reads `ledger.jsonl` only) never counts a check as a message.
 * It never queues an order itself: `converse.ts` is the one file that may name the queue, so the order goes through `createConverse` and the real port, and a red is delivered to `ceo` by the tick step in `wake.ts`.
 * `forward` throws after writing its line when the acknowledgement cannot be sent, so the line is judged and the throw is only kept as a word.
 * @param options the parts a test may replace, all optional
 * @param options.home the home directory the ledger is under
 * @param options.now returns the current time in ms
 * @param options.queue the queue port, the real one when left out
 * @param options.queuePath the queue file, the port's own default when left out
 * @param options.agents returns the seats' labels and statuses, or null when the roster cannot be read
 * @param options.recorder the recording provider whose `send` is given to `converse`
 */
export async function sendSelftest({ home = homedir(), now = Date.now, queue, queuePath, agents, recorder = createRecorder() }: { home?: string; now?: () => number; queue?: QueuePort; queuePath?: string; agents?: () => { label: string; status: string; }[] | null; recorder?: ReturnType<typeof createRecorder>; } = {}) {
  const ledger = createLedger({ path: selftestPaths(home).ledger, now });
  const updateId = 1 + Math.max(0, ...ledger.read().map((line) => (Number.isSafeInteger(line.updateId) ? line.updateId : 0)));
  const port = queue ?? (await realQueue());
  const where = queuePath ?? port.defaultQueuePath?.();
  const handled = createInbound({ ledger, chairman: SYNTHETIC_CHAIRMAN }).handle(syntheticUpdate({ updateId, text: selftestText(updateId), at: now() }));
  const thrown = handled.action === "forward"
    ? await forwardKeepingThrow({ chairman: SYNTHETIC_CHAIRMAN, queuePath: where, ledger, send: recorder.send, now, agents, queue: port }, handled.accepted)
    : null;
  const line = ledger.read().findLast((candidate) => candidate.origin === "converse" && candidate.updateId === updateId) ?? null;
  return { updateId, handled: { action: handled.action, reason: "reason" in handled ? handled.reason : null }, thrown, line, recorded: recorder.sent, queue: port, queuePath: where, ledgerPath: ledger.path };
}

async function forwardKeepingThrow(wiring: Parameters<typeof createConverse>[0], accepted: Parameters<ReturnType<typeof createConverse>["forward"]>[0]): Promise<string | null> {
  const converse = createConverse(wiring);
  let thrown: string | null = null;
  await converse.forward(accepted).catch((error) => {
    thrown = describeError(error);
  });
  return thrown;
}

/**
 * An update shaped as Telegram's `getUpdates` entry, from the synthetic chairman.
 * @param options the update's parts
 * @param options.updateId the id the update carries
 * @param options.text the words of the message
 * @param options.at when the message was sent, in ms
 */
export function syntheticUpdate({ updateId, text, at }: { updateId: number; text: string; at: number; }): Record<string, any> {
  const { userId, chatId } = SYNTHETIC_CHAIRMAN;
  return { update_id: updateId, message: { message_id: updateId, from: { id: userId, is_bot: false, first_name: "selftest" }, chat: { id: chatId, type: "private" }, date: Math.floor(at / 1000), text } };
}

/**
 * The words the seat reads: synthetic first, and a request to do nothing at all.
 * @param runId the run's number, which the words carry
 */
export function selftestText(runId: number): string {
  return `SYNTHETIC SELF-TEST ${runId}, NOT THE CHAIRMAN: atomaut messaging:selftest is checking the path from his chat to you. Take no action, send nothing to the chat and answer nobody; end your turn at once.`;
}

/** The recording provider: what the chairman WOULD have received, in an array. Its `send` is the only one `runSelftest` gives `converse`. */
export function createRecorder() {
  const sent: { messageRef: string; text: string; replyTo?: string; }[] = [];
  return {
    sent,
    async send({ text, replyTo }: { text: string; replyTo?: string; }) {
      const messageRef = `selftest-${sent.length + 1}`;
      sent.push({ messageRef, text, replyTo });
      return { messageRef };
    },
  };
}

/**
 * Judge a reading, waiting for a queued entry to be taken. `sleep` and `now` are injected so a test owns the clock.
 * The bound is ten minutes: a queued entry waits at most about one tick gap (411 s) and then the tick's own run to the queue phase (about 484 s), a reading of
 * `~/.cache/a11ign/tick-cost.jsonl` taken at one moment, so re-derive it before moving it.
 * @param reading the reading `sendSelftest` returned
 * @param options the clock and the bound, all optional
 * @param options.now returns the current time in ms
 * @param options.sleep waits between polls of the queue
 * @param options.boundMs how long to wait for the entry to be taken
 */
export async function judgeWaiting(reading: Awaited<ReturnType<typeof sendSelftest>>, { now = Date.now, sleep = (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }), boundMs = TAKEN_WITHIN_MS }: { now?: () => number; sleep?: (ms: number) => Promise<void>; boundMs?: number; } = {}) {
  const handoff = reading.line?.delivery === "queued" ? reading.line.handoff : null;
  const started = now();
  let taken = handoff === null ? null : entryLeft(reading, handoff);
  while (handoff !== null && !taken && now() - started < boundMs) {
    await sleep(POLL_MS);
    taken = entryLeft(reading, handoff);
  }
  return { ...judge(reading, handoff === null ? null : taken), waitedMs: now() - started };
}

/**
 * THE JUDGE, pure: the first stage that failed is the red, and an order that `ceo` took and not the liaison is a DEGRADED pass naming `ceo`. `taken` is null when the entry is
 * still queued and the bound has not passed: the result is then `pending`, which only the tick's two-phase run ever sees.
 * An order that `ceo` took and not the liaison is never green, because the chairman's message was not dropped but the liaison did not take it.
 * @param reading the reading `sendSelftest` returned
 * @param taken whether the queued entry has left the queue, or null when that is not known yet
 */
export function judge(reading: Awaited<ReturnType<typeof sendSelftest>>, taken: boolean | null): { result: "pass" | "degraded" | "red" | "pending"; stage: string | null; detail: string; stages: Stage[]; degraded: boolean; } {
  const stages = [listenStage(reading), queueStage(reading), seatStage(reading.line, taken), backStage(reading)];
  const failed = stages.find((stage) => stage.ok === false);
  const isDegraded = reading.line?.taker === FALLBACK_RECIPIENT;
  if (failed) return { result: "red", stage: failed.name, detail: failed.note, stages, degraded: isDegraded };
  if (stages.some((stage) => stage.ok === null)) return { result: "pending", stage: "seat", detail: stages.find((stage) => stage.ok === null)?.note ?? "", stages, degraded: isDegraded };
  const result = isDegraded ? "degraded" : "pass";
  return { result, stage: null, detail: isDegraded ? `the ${RECIPIENT} did not take it; ${FALLBACK_RECIPIENT} did (${reading.line?.refusals?.[0] ?? "no reason recorded"})` : "all four stages", stages, degraded: isDegraded };
}

function backStage({ line, recorded }: Awaited<ReturnType<typeof sendSelftest>>): Stage {
  const heard = recorded.some((message) => message.text === ACKNOWLEDGEMENT);
  const isAcknowledged = line !== null && line.ackRef !== null && line.ackRef !== undefined && heard;
  if (isAcknowledged) return { name: "back", ok: true, note: `the acknowledgement came back through the recorder (${line.ackRef})` };
  return { name: "back", ok: false, note: `the acknowledgement did not come back${line?.error ? `: ${line.error}` : ""}` };
}

function queueStage({ line, thrown }: Awaited<ReturnType<typeof sendSelftest>>): Stage {
  if (line === null) return { name: "queue", ok: false, note: `converse wrote no ledger line${thrown === null ? "" : `: ${thrown}`}` };
  if (line.verdict === "refused") return { name: "queue", ok: false, note: `neither ${RECIPIENT}'s queue nor ${FALLBACK_RECIPIENT}'s took it: ${line.refusals.join(" | ")}` };
  if (line.verdict === "unverified") return { name: "queue", ok: false, note: `a queue said it held the message and its entry is not in the queue file: ${line.refusals.join(" | ")}` };
  const how = line.delivery === "delivered" ? "typed into an idle seat" : `queued, handoff ${line.handoff}`;
  return { name: "queue", ok: true, note: `${line.taker} took it (${how})` };
}

function listenStage({ handled }: Awaited<ReturnType<typeof sendSelftest>>): Stage {
  return handled.action === "forward"
    ? { name: "listen", ok: true, note: "createInbound.handle forwarded the update" }
    : { name: "listen", ok: false, note: `createInbound.handle answered "${handled.action}"${handled.reason ? ` (${handled.reason})` : ""}, not forward` };
}

/**
 * The seat stage: whether the seat took the order, from the ledger line and whether the queued entry has left the queue.
 * @param line the ledger line `converse` wrote, or null
 * @param taken whether the queued entry has left the queue; null when that is not known yet
 * @param boundMs how long the entry had to leave the queue
 */
export function seatStage(line: Record<string, any> | null, taken: boolean | null, boundMs: number = TAKEN_WITHIN_MS): Stage {
  if (line?.delivery === "delivered") return { name: "seat", ok: true, note: `${line.taker} was between tasks and was typed into at once` };
  if (line?.delivery !== "queued") return { name: "seat", ok: null, note: "no queue took the order, so no seat could" };
  if (taken === true) return { name: "seat", ok: true, note: `the entry left ${line.taker}'s queue` };
  if (taken === false) return { name: "seat", ok: false, note: `entry ${line.handoff} was still in ${line.taker}'s queue after ${Math.round(boundMs / 1000)} s` };
  return { name: "seat", ok: null, note: `entry ${line.handoff} is waiting for ${line.taker} to take it` };
}

/**
 * Whether a queued entry has left the queue. An entry the file does not hold is TAKEN, so a queue file that cannot be read is an error and never "taken".
 * @param options the queue and the file it is read from
 * @param options.queue the queue port
 * @param options.queuePath the queue file, the port's own default when left out
 * @param handoff the id of the queued entry
 */
export function entryLeft({ queue, queuePath }: { queue: QueuePort; queuePath?: string; }, handoff: string): boolean {
  const path = queuePath ?? queue.defaultQueuePath?.();
  if (path === undefined) throw new Error("selftest: the queue port names no queue file to read back");
  return queue.readHandoffs(path).every((entry) => entry.id !== handoff);
}

export function formatReading(verdict: Awaited<ReturnType<typeof judgeWaiting>>, reading: Awaited<ReturnType<typeof sendSelftest>>): string[] {
  const mark = (ok: boolean | null) => (ok === null ? "not reached" : (ok ? "ok" : "FAILED"));
  return [
    `messaging:selftest ${verdict.result.toUpperCase()}${verdict.stage ? ` at the ${verdict.stage} stage` : ""}: ${verdict.detail}`,
    ...verdict.stages.map((stage) => `  ${stage.name.padEnd(6)} ${mark(stage.ok).padEnd(11)} ${stage.note}`),
    `  waited ${Math.round(verdict.waitedMs / 1000)} s for the seat; recorded ${reading.recorded.length} message(s) that were NOT sent to any chat`,
    `ledger: ${reading.ledgerPath}`,
    `line: ${JSON.stringify(reading.line)}`,
  ];
}

/**
 * THE WORK TICK'S CALL: never waits. A queued entry is remembered in the state file and settled by a later tick; everything else is judged now.
 * @param options the clock, the version and the ports, all optional
 * @param options.home the home directory the state and ledger are under
 * @param options.now returns the current time in ms
 * @param options.current the checkout's release version, or null when it is at no tag
 * @param options.changedFiles the files changed between two versions, or null when that cannot be read
 * @param options.queue the queue port, the real one when left out
 * @param options.queuePath the queue file, the port's own default when left out
 * @param options.agents returns the seats' labels and statuses, or null when the roster cannot be read
 * @param options.recorder the recording provider, a fresh one when left out
 */
export async function tickSelftest({ home = homedir(), now = Date.now, current = liveToolVersion(), changedFiles, queue, queuePath, agents, recorder }: { home?: string; now?: () => number; current?: string | null; changedFiles?: (lastPassed: string, current: string) => string[] | null; queue?: QueuePort; queuePath?: string; agents?: () => { label: string; status: string; }[] | null; recorder?: ReturnType<typeof createRecorder>; } = {}): Promise<{ lines: string[]; report: string | null; }> {
  const paths = selftestPaths(home);
  const state = readState(paths.state);
  const at = now();
  if (state.pending !== null) return settlePending({ paths, state, at, queue, queuePath });
  const due = dueSinceLastPass({ state, current, changedFiles, at });
  if (!due.run || current === null) return skipRun({ path: paths.state, state, current, due });
  const reading = await sendSelftest({ home, now, queue, queuePath, agents, recorder });
  return settleSent({ paths, state, current, at, reading, reason: due.reason });
}

function dueSinceLastPass({ state, current, changedFiles, at }: { state: ReturnType<typeof readState>; current: string | null; changedFiles: ((lastPassed: string, current: string) => string[] | null) | undefined; at: number; }) {
  const files = filesChangedBetween(state.lastPassed, current, changedFiles);
  return selftestDue({ lastPassed: state.lastPassed, current, changedFiles: files, pending: false, lastAttemptAt: state.lastAttemptAt, now: at });
}

function skipRun({ path, state, current, due }: { path: string; state: Record<string, any>; current: string | null; due: ReturnType<typeof selftestDue>; }): { lines: string[]; report: string | null; } {
  if (due.settled) writeState(path, { ...state, decidedFor: current });
  return { lines: [`messaging selftest: not run, ${due.reason}`], report: null };
}

function settleSent({ paths, state, current, at, reading, reason }: { paths: { ledger: string; state: string; }; state: Record<string, any>; current: string; at: number; reading: Awaited<ReturnType<typeof sendSelftest>>; reason: string; }): { lines: string[]; report: string | null; } {
  const verdict = judge(reading, null);
  if (verdict.result === "pending") {
    writeState(paths.state, { ...state, lastAttemptAt: at, pending: { version: current, handoff: reading.line?.handoff, taker: reading.line?.taker, queuedAt: at, updateId: reading.updateId, degraded: verdict.degraded } });
    return { lines: [`messaging selftest: sent for ${current} (${reason}); waiting for ${reading.line?.taker} to take ${reading.line?.handoff}`], report: null };
  }
  return finish({ paths, state, current, verdict, at, updateId: reading.updateId, lead: reason });
}

/**
 * The files changed between the last passing version and the current one, `null` when either is not known or the comparison names none.
 * @param lastPassed the version the last run passed at, `null` when there was none
 * @param current the current tool version, `null` when it could not be read
 * @param changedFiles the caller's seam for the comparison, the repository's own files when it is not given
 */
function filesChangedBetween(lastPassed: string | null, current: string | null, changedFiles: ((lastPassed: string, current: string) => string[] | null) | undefined): string[] | null {
  if (lastPassed === null || current === null) return null;
  return (changedFiles ?? repositoryFilesChanged)(lastPassed, current);
}

/**
 * The repository's own comparison: the files that changed between two versions, read from this package's tree.
 * @param lastPassed the older version
 * @param current the newer version
 */
function repositoryFilesChanged(lastPassed: string, current: string): string[] | null {
  return filesChanged(fileURLToPath(new URL("../..", import.meta.url)), lastPassed, current);
}

/**
 * Write whole, then rename: a tick killed mid-write leaves the old state, never half of a new one.
 * @param path the state file
 * @param state the state to write
 */
function writeState(path: string, state: Record<string, unknown>) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(state)}\n`);
  renameSync(`${path}.tmp`, path);
}

function finish({ paths, state, current, verdict, at, updateId, lead }: { paths: { ledger: string; state: string; }; state: Record<string, any>; current: string; verdict: { result: string; stage: string | null; detail: string; }; at: number; updateId: number; lead: string; }): { lines: string[]; report: string | null; } {
  const done = afterRun(state, { version: current, verdict, at });
  writeState(paths.state, done.state);
  appendFileSync(paths.ledger, `${JSON.stringify({ direction: "selftest", updateId, result: verdict.result, stage: verdict.stage, detail: verdict.detail, version: current, ts: new Date(at).toISOString() })}\n`, { mode: 0o600 });
  return { lines: [`messaging selftest ${verdict.result.toUpperCase()}${verdict.stage ? ` at ${verdict.stage}` : ""} for ${current}: ${verdict.detail} (${lead})`], report: done.report };
}

/**
 * The state after a finished run, and the one report `ceo` is owed (null when it was told this already).
 * @param state the state before the run
 * @param options the finished run
 * @param options.version the release version the run was for
 * @param options.verdict the judged result of the run
 * @param options.verdict.result pass, degraded, red or pending
 * @param options.verdict.stage the stage that failed, or null
 * @param options.verdict.detail what the judge says about the run
 * @param options.at when the run finished, in ms
 */
function afterRun(state: Record<string, any>, { version, verdict, at }: { version: string; verdict: { result: string; stage: string | null; detail: string; }; at: number; }): { state: Record<string, any>; report: string | null; } {
  const isPassed = verdict.result === "pass" || verdict.result === "degraded";
  const key = `${version}:${verdict.result}:${verdict.stage}`;
  const isOwed = verdict.result !== "pass" && state.lastReported !== key;
  return {
    state: { ...state, pending: null, lastPassed: isPassed ? version : state.lastPassed, lastAttemptAt: isPassed ? null : at, lastRed: isPassed ? null : verdict.stage, lastReported: verdict.result === "pass" ? null : key },
    report: isOwed ? reportText(verdict, version) : null,
  };
}

/**
 * The report `ceo` reads; no clock in it, so a repeat of the same failure is the same words.
 * @param verdict the judged result to report
 * @param verdict.result pass, degraded, red or pending
 * @param verdict.stage the stage that failed, or null
 * @param verdict.detail what the judge says about the result
 * @param version the release version the result is for
 */
export function reportText(verdict: { result: string; stage: string | null; detail: string; }, version: string): string {
  const head = verdict.result === "red" ? `RED at the ${verdict.stage} stage` : `DEGRADED, not green: the ${RECIPIENT} did not take it`;
  return [
    `atomaut messaging:selftest, ${version}: the chairman's path (listen, queue, seat, back) is ${head}.`,
    verdict.detail,
    "The chairman was sent nothing and has not been told: this is a check, and the recorder took the acknowledgement.",
    "Reading: `pnpm exec atomaut messaging:selftest` walks it again and prints the stages. Row: " + homeProjectDeclaration().tracker[0].repo + "#3540.",
  ].join("\n");
}

async function settlePending({ paths, state, at, queue, queuePath }: { paths: { ledger: string; state: string; }; state: Record<string, any>; at: number; queue?: QueuePort; queuePath?: string; }): Promise<{ lines: string[]; report: string | null; }> {
  const { pending } = state;
  const port = queue ?? (await realQueue());
  const isTaken = entryLeft({ queue: port, queuePath }, pending.handoff);
  const line = { delivery: "queued", handoff: pending.handoff, taker: pending.taker };
  if (!isTaken && at - pending.queuedAt < TAKEN_WITHIN_MS) return { lines: [`messaging selftest: still waiting for ${pending.taker} to take ${pending.handoff}`], report: null };
  const seat = seatStage(line, isTaken);
  const verdict = seat.ok ? { result: pending.degraded ? "degraded" : "pass", stage: null, detail: seat.note } : { result: "red", stage: "seat", detail: seat.note };
  return finish({ paths, state, current: pending.version, verdict, at, updateId: pending.updateId, lead: "settled" });
}

/**
 * WHETHER THE TICK RUNS THE SELF-TEST, a pure function of what it is told. `changedFiles` is `git diff --name-only <lastPassed> <current>`, or null when that could not be read:
 * not-knowing is a reason to run and never a reason not to. `settled` says the answer cannot change for this version (it passed, or it changed no messaging path), so the tick may
 * remember it and stop asking; a no-run for any other reason (a run waiting for the seat, a back-off) is not settled.
 * @param options the release state and the clock
 * @param options.lastPassed the last version that passed, or null when there was none
 * @param options.current the current release version, or null when there is none
 * @param options.changedFiles the files changed between them, or null when that cannot be read
 * @param options.pending whether a run is waiting for the seat
 * @param options.lastAttemptAt when the last run was attempted, or null
 * @param options.now the current time in ms
 */
export function selftestDue({ lastPassed, current, changedFiles, pending, lastAttemptAt, now }: { lastPassed: string | null; current: string | null; changedFiles: readonly string[] | null; pending: boolean; lastAttemptAt: number | null; now: number; }): { run: boolean; settled: boolean; reason: string; } {
  if (current === null) return { run: false, settled: false, reason: "the checkout is at no release tag, so there is no release to check" };
  if (pending) return { run: false, settled: false, reason: "a run is waiting for the seat to take its entry" };
  if (lastPassed === current) return { run: false, settled: true, reason: `${current} already passed` };
  if (lastPassed !== null && changedFiles !== null && !touchesMessaging(changedFiles)) return { run: false, settled: true, reason: `${lastPassed} to ${current} touches no messaging path` };
  if (lastAttemptAt !== null && now - lastAttemptAt < RETRY_AFTER_MS) return { run: false, settled: false, reason: "the last run was red and its back-off has not passed" };
  if (lastPassed === null) return { run: true, settled: false, reason: `no run is recorded as passed, so ${current} is checked` };
  return { run: true, settled: false, reason: changedFiles === null ? `the change from ${lastPassed} could not be read` : `${lastPassed} to ${current} touches a messaging path` };
}

/**
 * Whether some shipped file under a messaging path changed.
 * @param files the changed files, as `git diff --name-only` names them
 */
export function touchesMessaging(files: readonly string[]): boolean {
  return files.some((file) => !TEST_FILE.test(file) && MESSAGING_PATH.test(file));
}

/**
 * The files that changed between two versions in the repository at `git`, or null when that cannot be read. An unknown tag (pruned, never fetched) is
 * "could not determine", which `selftestDue` answers by running.
 * @param git the repository's directory
 * @param lastPassed the older version
 * @param current the newer version
 */
function filesChanged(git: string, lastPassed: string, current: string): string[] | null {
  try {
    return gitIn(git)(["diff", "--name-only", lastPassed, current]).split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
