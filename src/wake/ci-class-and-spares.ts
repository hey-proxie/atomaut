import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  RESTART_STATE_FILE, RESTART_RESEND_WINDOW_MS, readJsonObject, INTERRUPTED_SETTLE_MS,
} from "../claim-stall/stall-causes-and-claim-readings.ts";
import {
  readHerdrRestart, paneInterrupted, paneThrashed, killedDeliveries, writeJsonObject,
} from "../claim-stall.ts";
import { firstLine } from "../herdr-agents.ts";
import { WAKEABLE, engineerEligibility, guardedGh, paneReader } from "./exit-and-limits.ts";
import { cyclesReport, drainedRoles } from "./release-line-and-seats.ts";
import { ESCALATED, VOIDED, handoffQueuePath, queueHandoff } from "./seat-reset.ts";
import { isSpareRole, readLedgerDeliveries, sessionStateOf } from "./merge-queue-wait.ts";
import { isPersistentRole } from "./fyi-delivery-and-limits.ts";
import { WAKE_TTL_MS, escalatedKeys, readSpareCycles, sparePathsFrom } from "./session-endings.ts";
import { rows } from "../plugins/rows.ts";
import { defaultRun } from "../reviewer-gate-sync.ts";
import {
  readDeliveredHandoffs, resumePrompt, sessionMoved, thrashEscalationPrompt,
} from "./ci-class-and-spares-m1.ts";
import { RESTART_ACT_HORIZON_MS, assistantTimestamps, instancesNow } from "./ci-class-and-spares-m2.ts";
export { RESTART_ACT_HORIZON_MS, assistantTimestamps, exitCannotAsk, keptClaimsPath, memoised, performClaimReleases, performRelease, performReleases, pruneGoneKeptClaims, readKeptClaims, writeKeptClaims } from "./ci-class-and-spares-m2.ts";
export type { ReleaseRequest } from "./ci-class-and-spares-m2.ts";
export { drainNow, endFinishedSpares, heldRowsOfSpare, heldRowsReadOncePerTick, readDeliveredHandoffs, resumePrompt, sessionMoved, settleEndedOrders, spareWorktrees, tearDownSpares, thrashEscalationPrompt, withCiFailureClass, withReviewDepth, workspaceIdOf } from "./ci-class-and-spares-m1.ts";
export type { ReleaseDeps, TeardownDeps } from "./ci-class-and-spares-m1.ts";

// --- #2470: A DELIVERY A RESTART KILLED IS UNDELIVERED, AND AN INTERRUPTED PANE IS A STALL THE GATE CAN SEE
//
// MEASURED 2026-09-25 BY THE CHAIRMAN. `product-manager`'s answer asks went out at 12:00:45Z, the OOM restart of `herdr.service` hit at
// 12:01:53Z (68 seconds later), every session came back idle or `Interrupted`, and the ledger had already recorded each ask as DELIVERED --
// so the gate never sent it again and nine workers sat on finished or half-finished work until a person nudged them by hand. Two readings
// find those, and they are asked together because they are one defect:
//   THE RESTART   `systemctl --user show herdr.service -p ActiveEnterTimestamp` (through a seam), answering for the LATEST start only.
//   THE PANE      the last line of a pane's output reads `Interrupted`: `herdr agent read <name>` -- the pane's own recent OUTPUT, one call per
//                 idle session -- and never herdr's `idle`, which it reports for every interrupted pane.
//
// WHAT IT DOES FOR AN EARLIER RESTART, stated because `ActiveEnterTimestamp` cannot say: nothing. The last restart ACTED ON is kept in
// `restart-resends.json`; a restart older than that, or older than `RESTART_ACT_HORIZON_MS`, is history and is never re-read as an outage.
// Two restarts between two ticks are one event to this file, and a delivery older than the window before the FIRST of them is not recovered.

/**
 * {@link recoverInterruptedWork} with the REAL host: the live `herdr.service` start, and a movement test read from the sessions' own transcripts
 * (asked once per session for the length of the tick). The pure function takes both as arguments so a test states them, and cannot be
 * handed a live `systemctl` by forgetting to.
 */
export function recoverNow(agents: { label: string; status: string; }[], ledgerPath: string) {
  const timestamps = memoisedByArgument((label: string) => assistantTimestamps(label));
  const lastActive = (label: string) => {
    const times = timestamps(label);
    return times === null || times.length === 0 ? null : Math.max(...times);
  };
  return recoverInterruptedWork({ agents, ledgerPath, restartAt: readHerdrRestart(systemctlShow), moved: sessionMoved(timestamps), lastActive });
}

/**
 * THE TICK'S RECOVERY: find the sessions a restart or a kill interrupted, take back the deliveries that never arrived, and QUEUE what to send.
 *
 *   - a CAUSE delivery that never arrived gets a `VOIDED` ledger line, so the gate's order is offered again as if it had not happened and the
 *     run's count is where it was (`wake` reads the recent VOIDED keys and delivers those as plain prompts, never behind a `/clear`);
 *   - an AUTHORED delivery that never arrived is appended to the queue again from its retained text, as a fresh live line;
 *   - an interrupted pane gets a RESUME order: an authored handoff with `resume: true`, which is what makes it reach a session on a tick whose
 *     gate found nothing (`work-tick` runs this BEFORE its quiet exit and delivers the queue when it is not empty).
 *
 * ONCE PER RESTART, and the record of it is written LAST, so a tick that dies partway re-derives the same set: a voided line already on the
 * ledger takes back nothing twice (it is matched by its delivery time), and a re-queued handoff folds into the same id.
 * NEVER THROWS -- it must not stop the tick that delivers work -- and says so.
 *
 *
 *   `restartAt`, `moved` and `lastActive` are REQUIRED: a default would be a live `systemctl` and a live transcript read, which a test reaches by forgetting
 * @returns what was done, one line each
 */
export function recoverInterruptedWork({ agents, ledgerPath, now = Date.now(), restartAt, run = defaultRun,
  log = (line) => { process.stderr.write(line); }, moved, lastActive }: {
        agents: { label: string; status: string; }[]; ledgerPath: string; now?: number; restartAt: number | null;
        run?: (args: string[]) => string; log?: (line: string) => void; moved: (label: string, from: number, to: number) => boolean;
        lastActive: (label: string) => number | null;
    }): string[] {
  try {
    const statePath = `${dirname(ledgerPath)}/${RESTART_STATE_FILE}`;
    const state = readJsonObject(statePath);
    const queuePath = handoffQueuePath(ledgerPath);
    const found = recoverableWork({ now, agents, actedRestart: state.restartAt ?? null, restartAt, moved, lastActive,
      paneText: paneReader(run), resentAt: state.resent ?? {}, deliveries: () => deliveriesOf(ledgerPath, queuePath) });
    const hasNothingFound = found.killed.length === 0 && found.interrupted.length === 0 && found.thrashed.length === 0 && found.restartActed === null;
    if (hasNothingFound) return [];
    const lines = actOnKilledWork({ found, now, ledgerPath, queuePath });
    writeJsonObject(statePath, { restartAt: found.restartActed ?? state.restartAt ?? null, resent: resentAfter(state.resent ?? {}, found, now) });
    for (const line of lines) log(`${line}\n`);
    return lines;
  } catch (err) {
    log(`recovery FAILED (${firstLine(err)}): no killed delivery was re-sent and no pane was resumed this tick.\n`);
    return [];
  }
}

/**
 * What the tick recovers, decided from facts: the sessions whose pane reads `Interrupted`, the sessions whose pane reads the
 * autocompact thrash guard (#2745), and the deliveries a restart (or an interruption with no restart in view) killed -- inside
 * {@link RESTART_RESEND_WINDOW_MS} before it, to a target that made no move before it.
 *
 * A RESTART IS ACTED ON ONCE (`actedRestart`): the re-send is itself a delivery stamped AFTER the restart, so the window excludes it, and
 * the record of the last restart acted on keeps a second tick from re-deriving the same set. An INTERRUPTED pane with no restart in view
 * treats NOW as the moment of the interruption (its real time is unknown), and a session already re-sent inside one wake window is not
 * sent to again, so a pane that stays interrupted is not resent to on every tick. A THRASHED session shares the same idempotency (`quiet`,
 * `resentAt`) so a pane that stays on the thrash message is not escalated again on every tick, but it never joins `killed`: nothing
 * delivered to it was killed, its own turn ended on its own.
 *
 *
 *
 *   `deliveries` is a thunk: it reads two ledgers, and is called only when a restart is fresh or a pane is interrupted
 */
export function recoverableWork<D extends { session: string, at: number }>({ now, restartAt, actedRestart, agents, paneText, lastActive, deliveries, moved, resentAt }: {
        now: number; restartAt: number | null; actedRestart: number | null; agents: { label: string; status: string; }[];
        paneText: (label: string) => string | null; lastActive: (label: string) => number | null; deliveries: () => D[];
        moved: (session: string, from: number, to: number) => boolean; resentAt: Record<string, number>;
    }): { interrupted: string[]; thrashed: string[]; killed: D[]; restartActed: number | null; } {
  const recent = restartAt !== null && restartAt > (actedRestart ?? 0) && now - restartAt <= RESTART_ACT_HORIZON_MS;
  const quiet = (session: string) => now - (resentAt[session] ?? -Infinity) < WAKE_TTL_MS;
  // SETTLED: Claude Code prints the same sentence when a PERSON presses Esc, and a person who stopped a session is about to type. A pane is resumed
  // only once its session has been SILENT for `INTERRUPTED_SETTLE_MS`, and a session whose last activity cannot be established is left alone.
  const settled = (label: string) => { const at = lastActive(label); return at !== null && now - at >= INTERRUPTED_SETTLE_MS; };
  // ONE PANE READ PER WAKEABLE, SETTLED, NOT-RECENTLY-RESENT-TO SESSION -- shared between the interrupted and the thrashed check, so
  // adding the second reading does not double `herdr`'s per-session cost.
  const wakeable = agents.filter((a) => WAKEABLE.includes(a.status) && !quiet(a.label) && settled(a.label));
  const texts = new Map(wakeable.map((a) => ([a.label, paneText(a.label)] as [string, string | null])));
  const interrupted = wakeable.filter((a) => paneInterrupted(texts.get(a.label))).map((a) => a.label);
  const thrashed = wakeable.filter((a) => paneThrashed(texts.get(a.label))).map((a) => a.label);
  // THE LEDGERS ARE READ ONLY WHEN THERE IS SOMETHING TO RECOVER: the common tick has neither a fresh restart nor an interrupted or thrashed pane.
  if (!recent && interrupted.length === 0 && thrashed.length === 0) return { interrupted, thrashed, killed: [], restartActed: null };
  const all = deliveries();
  const byRestart = recent ? killedDeliveries({ deliveries: all, at: (restartAt as number), until: now, moved }) : [];
  const byPane = killedDeliveries({ deliveries: all.filter((d) => interrupted.includes(d.session)), at: now, moved });
  return { interrupted, thrashed, killed: [...new Set([...byRestart, ...byPane])], restartActed: recent ? restartAt : null };
}

/** Every delivery on the two ledgers, each tagged with which. */
function deliveriesOf(ledgerPath: string, queuePath: string) {
  return [
    ...readLedgerDeliveries(ledgerPath).map((d) => ({ ...d, kind: ("cause" as const) })),
    ...readDeliveredHandoffs(queuePath).map((h) => ({ ...h, kind: ("handoff" as const) })),
  ];
}

/** Who was re-sent to and when: the last window's worth, plus this tick's. */
function resentAfter(before: Record<string, number>, found: ReturnType<typeof recoverableWork>, now: number) {
  const resent = Object.fromEntries(Object.entries(before).filter(([, at]) => now - Number(at) < RESTART_RESEND_WINDOW_MS));
  for (const d of found.killed) resent[d.session] = now;
  for (const label of found.interrupted) resent[label] = now;
  for (const label of found.thrashed) resent[label] = now;
  return resent;
}

/** A function asked once per argument for the length of a tick. */
function memoisedByArgument<A, R>(ask: (a: A) => R): (a: A) => R {
  const answers: Map<A, R> = new Map();
  return (argument) => {
    if (!answers.has(argument)) answers.set(argument, ask(argument));
    return (answers.get(argument) as R);
  };
}

const systemctlShow = (args: string[]) => execFileSync("systemctl", args, { encoding: "utf8", timeout: 10_000 });

/**
 * Perform what {@link recoverableWork} found: a VOIDED line per cause delivery, a fresh queue line per authored one.
 */
function actOnKilledWork({ found, now, ledgerPath, queuePath }: { found: ReturnType<typeof recoverableWork>; now: number; ledgerPath: string; queuePath: string; }): string[] {
  const lines = [];
  for (const killed of (found.killed as any[])) {
    if (killed.kind === "cause") {
      writeFileSync(ledgerPath, `${now}\t${VOIDED}\t${killed.key}\t${killed.at}\n`, { flag: "a" });
      lines.push(`RE-SENDING ${killed.key} to ${killed.session}: delivered ${new Date(killed.at).toISOString()} and the target made no move before the interruption (VOIDED on the ledger)`);
    } else {
      queueHandoff(queuePath, { session: killed.session, prompt: killed.prompt, decision: killed.decision, now, resume: true });
      lines.push(`RE-QUEUED ${killed.id} for ${killed.session}: delivered ${new Date(killed.at).toISOString()} and the target made no move before the interruption`);
    }
  }
  for (const label of found.interrupted) {
    queueHandoff(queuePath, { session: label, prompt: resumePrompt(), now, resume: true });
    lines.push(`RESUMING ${label}: its pane's last line reads Interrupted`);
  }
  // #2745: NOT A RESUME. A thrashed session is not told to continue -- see `thrashEscalationPrompt`'s own header for why -- and the
  // decision goes to `product-manager` instead, once per thrash episode (idempotent through the same `resentAt`/`quiet` as `interrupted`).
  for (const label of found.thrashed) {
    queueHandoff(queuePath, { session: "product-manager", prompt: thrashEscalationPrompt(label), now });
    lines.push(`ESCALATING ${label} to product-manager: its last turn ended in the autocompact thrash guard`);
  }
  return lines;
}

/**
 * The tick's pool eligibility: B2, the drain, and "one instance, one row" (#2407) -- the last read from the registry the
 * teardown keeps and the roster's `spare` mark.
 */
export function poolEligibility(spares: { registry: string; }, drained: readonly string[]) {
  return engineerEligibility({ drained, spare: (label) => isSpareRole(label), persistent: (label) => isPersistentRole(label),
    instances: instancesNow(spares.registry) });
}

/**
 * `pnpm run spawn:cycles`: print the current clean run and the ledger's last line, from the same ledger the
 * teardown writes. Kept out of `main` so a `--cycles` call never reads the tick's stdin.
 */
export function printCycles(ledgerPath: string) {
  const report = cyclesReport(readSpareCycles(sparePathsFrom(ledgerPath).cycles), drainedRoles());
  process.stdout.write(report.stdout);
  process.stderr.write(report.stderr);
  process.exit(report.exit);
}

/**
 * The pool router's reason to skip an engineer: the eligibility rule's first, then being out of allowance. Without the
 * second a pool order (`engineers`) picked the first idle seat, was refused for it, and never reached the next one.
 */
export function poolEngineerReason(eligibility: (label: string) => string | null, unavailable: (label: string) => string | null): (label: string) => string | null {
  return (label) => eligibility(label) ?? unavailable(label);
}

/**
 * What `escalateStuck` remembers between ticks: which keys it already labelled this run, and how to add one. Read AFTER the
 * `RESET` lines of this tick are written, so a cause that went away and came back escalates again.
 */
export function escalationMemory(ledgerPath: string, unavailable: (label: string) => string | null) {
  return { escalated: escalatedKeys(ledgerPath), unavailable,
    ask: { post: (row: number, body: string) => { rows().commentOnRow({ number: row, body, run: guardedGh }); },
      stateOf: sessionStateOf, now: Date.now },
    record: (key: string) => writeFileSync(ledgerPath, `${Date.now()}\t${ESCALATED}\t${key}\n`, { flag: "a" }) };
}

// --- #4630: A HAIKU START THAT IS NOT COPING RESTARTS ON SONNET
//
// THE DECISION IS `engineer-escalation.ts`'s AND PURE; THIS PERFORMS IT, because ending a process and starting one is this file's. It sits BETWEEN the releases and the
// delivery: a release changes who holds what, and everything after reads that. THE CLAIM IS NEVER RELEASED: the worker's own workspace is closed, the row keeps its
// `session:` label, its branch and its worktree, and a new process is started under the SAME address in that worktree through {@link spawnWorker} (the existing spawn path,
// with `as` naming the address and a claimer that hands back the claim that is already made). Nothing is re-won, so no `row-claim` decline or claim is run.

/** One Haiku worker that has reached a cap, and the sentence the brief and the row comment carry. */
export type Escalation = { row: number; session: string; reason: string };
