/**
 * The tick's recovery of work a restart or a kill interrupted: finds the sessions and deliveries to recover, then voids and re-queues what must be sent again.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { RESTART_STATE_FILE, RESTART_RESEND_WINDOW_MS, readJsonObject, INTERRUPTED_TEXT, INTERRUPTED_SETTLE_MS, THRASH_TEXT } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { readHerdrRestart, paneInterrupted, paneThrashed, killedDeliveries, writeJsonObject } from "../../claims/claim-stall.ts";
import { firstLine, herdrAgentName } from "../../herdr-agents.ts";
import { SESSION_ID, WAKEABLE, paneReader, transcriptOf } from "../exit-and-limits.ts";
import { VOIDED, declaresDecision, deliveredId, handoffQueuePath, queueHandoff } from "../seat-reset.ts";
import { readLedgerDeliveries, readTextOrNull } from "../merge-queue-wait.ts";
import { WAKE_TTL_MS } from "../session-endings.ts";
import { defaultRun } from "../../reviewer/reviewer-gate-sync.ts";

/**
 * How old a restart may be and still be an outage to recover from. NOT MEASURED, and said so: a day is long enough that a tick which was
 * down over a restart still acts, and short enough that the first tick after this ships does not re-send a week-old order.
 * A restart older than this is history and is never re-read as an outage.
 */
export const RESTART_ACT_HORIZON_MS = 24 * 60 * 60 * 1000;

/**
 * {@link recoverInterruptedWork} with the REAL host: the live `herdr.service` start, and a movement test read from the sessions' own transcripts
 * (asked once per session for the length of the tick). The pure function takes both as arguments so a test states them, and cannot be
 * handed a live `systemctl` by forgetting to.
 * The restart reading answers only for the latest start, so two restarts between two ticks are one event, and a delivery older than the window before the first of them is not recovered.
 * @param agents the workspace's agents, by label and status
 * @param ledgerPath the delivery ledger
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
 * The record of a restart is written LAST, so a tick that dies partway re-derives the same set: a voided line takes back nothing twice, and a re-queued handoff folds into the same id.
 * It never throws, since it must not stop the tick that delivers work.
 * `restartAt`, `moved` and `lastActive` are required: a default would be a live `systemctl` and a live transcript read, which a test reaches by forgetting to pass one.
 * @param given the tick's facts, read by destructuring
 * @param given.agents the workspace's agents, by label and status
 * @param given.ledgerPath the delivery ledger; the restart record sits beside it
 * @param given.now the clock, `Date.now()` unless given
 * @param given.restartAt the start of the latest herdr restart in ms, or `null`
 * @param given.run the command runner for the pane reads, `defaultRun` unless given
 * @param given.log where each line is said, stderr by default
 * @param given.moved whether a session moved between two instants
 * @param given.lastActive when a session last acted, in ms, or `null`
 * @returns what was done, one line each
 */
export function recoverInterruptedWork({ agents, ledgerPath, now = Date.now(), restartAt, run = defaultRun,
  log = (line) => { process.stderr.write(line); }, moved, lastActive }: {
        agents: { label: string; status: string; }[]; ledgerPath: string; now?: number; restartAt: number | null;
        run?: (args: string[]) => string; log?: (line: string) => void; moved: (label: string, from: number, to: number) => boolean; lastActive: (label: string) => number | null;
    }): string[] {
  try {
    return recoverOnce({ agents, ledgerPath, now, restartAt, run, log, moved, lastActive });
  } catch (err) {
    log(`recovery FAILED (${firstLine(err)}): no killed delivery was re-sent and no pane was resumed this tick.\n`);
    return [];
  }
}

function recoverOnce({ agents, ledgerPath, now, restartAt, run, log, moved, lastActive }: { agents: { label: string; status: string; }[]; ledgerPath: string; now: number; restartAt: number | null; run: (args: string[]) => string; log: (line: string) => void; moved: (label: string, from: number, to: number) => boolean; lastActive: (label: string) => number | null; }): string[] {
  const statePath = `${dirname(ledgerPath)}/${RESTART_STATE_FILE}`;
  const state = readJsonObject(statePath);
  const queuePath = handoffQueuePath(ledgerPath);
  const found = recoverableWork({ now, agents, actedRestart: state.restartAt ?? null, restartAt, moved, lastActive,
    paneText: paneReader(run), resentAt: state.resent ?? {}, deliveries: () => deliveriesOf(ledgerPath, queuePath) });
  if (nothingFound(found)) return [];
  const lines = actOnKilledWork({ found, now, ledgerPath, queuePath });
  writeJsonObject(statePath, { restartAt: found.restartActed ?? state.restartAt ?? null, resent: resentAfter(state.resent ?? {}, found, now) });
  for (const line of lines) log(`${line}\n`);
  return lines;
}

function nothingFound(found: ReturnType<typeof recoverableWork>): boolean {
  return found.killed.length === 0 && found.interrupted.length === 0 && found.thrashed.length === 0 && found.restartActed === null;
}

/**
 * What the tick recovers, decided from facts: the sessions whose pane reads `Interrupted`, the sessions whose pane reads the
 * autocompact thrash guard, and the deliveries a restart (or an interruption with no restart in view) killed -- inside
 * {@link RESTART_RESEND_WINDOW_MS} before it, to a target that made no move before it.
 * A pane counts as interrupted only when its last output line reads `Interrupted`, never by herdr's `idle`, which it reports for every interrupted pane.
 * A restart is acted on once (`actedRestart`): the re-send is itself a delivery stamped after the restart, so the window excludes it, and the record of the last restart acted on keeps a second tick from re-deriving the same set.
 * An interrupted pane with no restart in view treats now as the moment of the interruption (its real time is unknown), and a session already re-sent inside one wake window is not sent to again, so a pane that stays interrupted is not resent to on every tick.
 * A thrashed session shares the same idempotency, so a pane that stays on the thrash message is not escalated again on every tick, but it never joins `killed`: nothing delivered to it was killed, its own turn ended on its own.
 * A pane is resumed only once its session has been silent for `INTERRUPTED_SETTLE_MS`, since Claude Code prints the same sentence when a person presses Esc, and a person who stopped a session is about to type.
 * One pane read per wakeable session is shared by the interrupted and thrashed checks, so the second reading does not double herdr's per-session cost.
 * The ledgers are read only when there is something to recover.
 * @param given the facts the recovery is decided from, read by destructuring
 * @param given.now the clock
 * @param given.restartAt the start of the latest herdr restart in ms, or `null`
 * @param given.actedRestart the start of the last restart acted on, or `null`
 * @param given.agents the workspace's agents, by label and status
 * @param given.paneText reads a session's pane, or `null` when it cannot
 * @param given.lastActive when a session last acted, in ms, or `null`
 * @param given.deliveries reads both ledgers; called only when a restart is fresh or a pane is interrupted
 * @param given.moved whether a session moved between two instants
 * @param given.resentAt when each session was last re-sent to, in ms
 */
export function recoverableWork<D extends { session: string, at: number }>({ now, restartAt, actedRestart, agents, paneText, lastActive, deliveries, moved, resentAt }: {
        now: number; restartAt: number | null; actedRestart: number | null; agents: { label: string; status: string; }[];
        paneText: (label: string) => string | null; lastActive: (label: string) => number | null; deliveries: () => D[];
        moved: (session: string, from: number, to: number) => boolean; resentAt: Record<string, number>;
    }): { interrupted: string[]; thrashed: string[]; killed: D[]; restartActed: number | null; } {
  const recent = restartAt !== null && restartAt > (actedRestart ?? 0) && now - restartAt <= RESTART_ACT_HORIZON_MS;
  const { interrupted, thrashed } = pausesOf({ agents, now, resentAt, lastActive, paneText });
  if (!recent && interrupted.length === 0 && thrashed.length === 0) return { interrupted, thrashed, killed: [], restartActed: null };
  const killed = killedOf({ recent, restartAt, interrupted, deliveries, moved, now });
  return { interrupted, thrashed, killed, restartActed: recent ? restartAt : null };
}

function pausesOf({ agents, now, resentAt, lastActive, paneText }: { agents: { label: string; status: string; }[]; now: number; resentAt: Record<string, number>; lastActive: (label: string) => number | null; paneText: (label: string) => string | null; }): { interrupted: string[]; thrashed: string[]; } {
  const wakeable = wakeableSessions({ agents, now, resentAt, lastActive });
  const texts = new Map(wakeable.map((a) => ([a.label, paneText(a.label)] as [string, string | null])));
  const interrupted = wakeable.filter((a) => paneInterrupted(texts.get(a.label))).map((a) => a.label);
  const thrashed = wakeable.filter((a) => paneThrashed(texts.get(a.label))).map((a) => a.label);
  return { interrupted, thrashed };
}

function wakeableSessions({ agents, now, resentAt, lastActive }: { agents: { label: string; status: string; }[]; now: number; resentAt: Record<string, number>; lastActive: (label: string) => number | null; }): { label: string; status: string; }[] {
  const quiet = (session: string) => now - (resentAt[session] ?? -Infinity) < WAKE_TTL_MS;
  const settled = (label: string) => {
    const at = lastActive(label);
    return at !== null && now - at >= INTERRUPTED_SETTLE_MS;
  };
  return agents.filter((a) => WAKEABLE.includes(a.status) && !quiet(a.label) && settled(a.label));
}

function killedOf<D extends { session: string, at: number }>({ recent, restartAt, interrupted, deliveries, moved, now }: { recent: boolean; restartAt: number | null; interrupted: string[]; deliveries: () => D[]; moved: (session: string, from: number, to: number) => boolean; now: number; }): D[] {
  const all = deliveries();
  const byRestart = recent ? killedDeliveries({ deliveries: all, at: (restartAt as number), until: now, moved }) : [];
  const byPane = killedDeliveries({ deliveries: all.filter((d) => interrupted.includes(d.session)), at: now, moved });
  return [...new Set([...byRestart, ...byPane])];
}

/**
 * Did a session act between two instants: an assistant entry in its transcript strictly between them. "No entry between the delivery and the
 * restart" implies none of the moves done-when 11 lists, so this errs toward NOT re-sending -- a session that read the order and did
 * something small is left alone. `true` for anything unestablishable: absence of evidence is not evidence a delivery was killed.
 * @param timestamps asked once per session by the caller (`assistantTimestamps`, memoised)
 */
export function sessionMoved(timestamps: (label: string) => number[] | null): (label: string, from: number, to: number) => boolean {
  return (label, from, to) => {
    const times = timestamps(label);
    return times === null || times.some((at) => at > from && at < to);
  };
}

/**
 * The timestamps (ms) of every assistant entry in a session's TRANSCRIPT, or `null` for anything that cannot be established (no session id,
 * no transcript, an unreadable file). The transcript records every assistant turn and every tool call the session makes, so it is a SUPERSET
 * of the moves done-when 11 lists: a commit, a push, a pull request, a row comment and a label change are each a tool call that lands in it.
 * @param label the session's label
 * @param given the seams for the lookup: the command runner, the home directory and the file reader
 * @param given.run the command runner that reads the agent's session id, `defaultRun` unless given
 * @param given.home the home directory the transcript is found under
 * @param given.read the file reader for the transcript
 */
export function assistantTimestamps(label: string, { run = defaultRun, home = homedir(), read = readFileSync }: { run?: (args: string[]) => string; home?: string; read?: typeof readFileSync; } = {}): number[] | null {
  try {
    return transcriptTimesOf({ label, run, home, read });
  } catch {
    return null;
  }
}

function transcriptTimesOf({ label, run, home, read }: { label: string; run: (args: string[]) => string; home: string; read: typeof readFileSync; }): number[] | null {
  const id = String(JSON.parse(run(["--session", "org", "agent", "get", herdrAgentName(label)]))?.result?.agent?.agent_session?.value ?? "");
  const path = SESSION_ID.test(id) ? transcriptOf(id, home) : null;
  return path === null ? null : assistantTimesIn(String(read(path, "utf8")));
}

/** @param transcript the JSONL text */
function assistantTimesIn(transcript: string): number[] {
  const times = [];
  for (const line of transcript.split("\n")) {
    const entry = transcriptEntry(line);
    if (entry?.type === "assistant" && entry.isSidechain !== true) times.push(Date.parse(entry.timestamp));
  }
  return times;
}

function transcriptEntry(line: string) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/**
 * Every delivery on the two ledgers, each tagged with which.
 * @param ledgerPath the delivery ledger
 * @param queuePath the handoff queue
 */
function deliveriesOf(ledgerPath: string, queuePath: string) {
  return [
    ...readLedgerDeliveries(ledgerPath).map((d) => ({ ...d, kind: ("cause" as const) })),
    ...readDeliveredHandoffs(queuePath).map((h) => ({ ...h, kind: ("handoff" as const) })),
  ];
}

/**
 * Every AUTHORED order the queue records as delivered, with its text, oldest first: `{ id, session, prompt, decision, at }`. The text is
 * still in the queue file -- a delivery is a line APPENDED, never an erasure -- which is what makes a re-send possible at all: an
 * authored order has no second copy anywhere else.
 * @param path the handoff queue file
 * @param read the file reader, `readFileSync` unless given
 */
export function readDeliveredHandoffs(path: string, read: typeof readFileSync = readFileSync): { id: string; session: string; prompt: string; decision: boolean; at: number; }[] {
  const raw = readTextOrNull(path, read);
  if (raw === null) return [];
  const latest: Map<string, any> = new Map();
  const delivered: { id: string; session: string; prompt: string; decision: boolean; at: number; }[] = [];
  for (const line of raw.split("\n")) collectDelivery({ line, latest, delivered });
  return delivered;
}

function collectDelivery({ line, latest, delivered }: { line: string; latest: Map<string, any>; delivered: { id: string; session: string; prompt: string; decision: boolean; at: number; }[]; }): void {
  if (line.trim() === "") return;
  const entry = JSON.parse(line);
  const id = deliveredId(entry);
  if (id === null && typeof entry.id === "string") latest.set(entry.id, entry);
  if (id !== null && latest.has(id)) {
    const text = latest.get(id);
    delivered.push({ id, session: text.session, prompt: text.prompt, decision: declaresDecision(text), at: Number(entry.at) });
  }
}

/**
 * Who was re-sent to and when: the last window's worth, plus this tick's.
 * @param before the re-send times read from the record
 * @param found what {@link recoverableWork} found this tick
 * @param now the clock
 */
function resentAfter(before: Record<string, number>, found: ReturnType<typeof recoverableWork>, now: number) {
  const resent = Object.fromEntries(Object.entries(before).filter(([, at]) => now - Number(at) < RESTART_RESEND_WINDOW_MS));
  for (const d of found.killed) resent[d.session] = now;
  for (const label of found.interrupted) resent[label] = now;
  for (const label of found.thrashed) resent[label] = now;
  return resent;
}

/**
 * A function asked once per argument for the length of a tick.
 * @param ask the function to remember the answers of
 */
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
 * @param given what was found, the clock, and the two ledger paths
 * @param given.found what {@link recoverableWork} found this tick
 * @param given.now the clock
 * @param given.ledgerPath the delivery ledger
 * @param given.queuePath the handoff queue
 */
function actOnKilledWork({ found, now, ledgerPath, queuePath }: { found: ReturnType<typeof recoverableWork>; now: number; ledgerPath: string; queuePath: string; }): string[] {
  const lines = [];
  for (const killed of (found.killed as any[])) lines.push(actOnKilled({ killed, now, ledgerPath, queuePath }));
  for (const label of found.interrupted) lines.push(resumeInterrupted({ label, now, queuePath }));
  for (const label of found.thrashed) lines.push(escalateThrashed({ label, now, queuePath }));
  return lines;
}

function actOnKilled({ killed, now, ledgerPath, queuePath }: { killed: { kind: string; key: string; session: string; at: number; id: string; prompt: string; decision: boolean; }; now: number; ledgerPath: string; queuePath: string; }): string {
  return killed.kind === "cause" ? voidCauseDelivery({ killed, now, ledgerPath }) : requeueDelivery({ killed, now, queuePath });
}

function voidCauseDelivery({ killed, now, ledgerPath }: { killed: { key: string; session: string; at: number; }; now: number; ledgerPath: string; }): string {
  writeFileSync(ledgerPath, `${now}\t${VOIDED}\t${killed.key}\t${killed.at}\n`, { flag: "a" });
  return `RE-SENDING ${killed.key} to ${killed.session}: delivered ${new Date(killed.at).toISOString()} and the target made no move before the interruption (VOIDED on the ledger)`;
}

function requeueDelivery({ killed, now, queuePath }: { killed: { id: string; session: string; prompt: string; decision: boolean; at: number; }; now: number; queuePath: string; }): string {
  queueHandoff(queuePath, { session: killed.session, prompt: killed.prompt, decision: killed.decision, now, resume: true });
  return `RE-QUEUED ${killed.id} for ${killed.session}: delivered ${new Date(killed.at).toISOString()} and the target made no move before the interruption`;
}

function resumeInterrupted({ label, now, queuePath }: { label: string; now: number; queuePath: string; }): string {
  queueHandoff(queuePath, { session: label, prompt: resumePrompt(), now, resume: true });
  return `RESUMING ${label}: its pane's last line reads Interrupted`;
}

function escalateThrashed({ label, now, queuePath }: { label: string; now: number; queuePath: string; }): string {
  queueHandoff(queuePath, { session: "product-manager", prompt: thrashEscalationPrompt(label), now });
  return `ESCALATING ${label} to product-manager: its last turn ended in the autocompact thrash guard`;
}

/**
 * The order a THRASHED session's own pane does NOT get, and `product-manager` gets instead. Nothing else distinguishes "finished a turn"
 * from "the turn ended because Claude Code's own autocompact guard gave up on it", and a plain resume would very likely do exactly that
 * again: whatever filled its context is still there, unread, and "continue where you left off" reopens it. So the thrashed session gets
 * NOTHING here -- no resume, no order -- and the decision goes to `product-manager`, the routing rule's own reader for a report that
 * needs one (`.claude/rules/org-routing-and-timers.md`).
 * @param label the thrashed session's label
 */
export function thrashEscalationPrompt(label: string): string {
  return `\`${label}\`'S PANE ENDED ITS LAST TURN IN CLAUDE CODE'S OWN AUTOCOMPACT THRASH GUARD, NOT AN ORDINARY FINISH: its last `
    + `output reads \`${THRASH_TEXT}\` -- context refilled to the limit within 3 turns of a compaction, 3 times in a row, so Claude `
    + "Code stopped the turn itself rather than compact a fourth time. `herdr` reports this pane exactly as it reports any other "
    + "finished turn (`idle`/`done`), so nothing else in the org would have told you.\n"
    + `${label} WAS NOT RESUMED: whatever filled its context is still there, unread, and "continue where you left off" would very `
    + "likely refill it and trip the same guard again -- the defect this exists to stop, not repeat.\n"
    + "READ ITS ROW AND ITS WORKTREE FIRST, then pick one: RELEASE the claim so a fresh instance starts clean in the same worktree "
    + `(nothing built is lost); or, if it should keep the context it has, prompt it explicitly with \`pnpm run prompt:session `
    + `${label} "/clear, then re-read the row and continue"\` rather than a bare resume.`;
}

/**
 * The prompt an interrupted session gets: PLAIN (queued with `resume: true`, so it is never behind a `/clear`), naming what happened and what to
 * do -- and that nothing was cleared, because that is the property that makes it a resume.
 * "Killed mid-turn" is the first guess, since the OOM killer or a `herdr.service` restart takes every session at once, and herdr reports `idle` for each of them.
 */
export function resumePrompt(): string {
  return `YOU WERE INTERRUPTED. Your pane's last line reads \`${INTERRUPTED_TEXT}\` and has read it for at least ${INTERRUPTED_SETTLE_MS / 60_000} minutes: `
    + "the process under you was most likely killed mid-turn (a restart of `herdr.service`, or the kernel's OOM killer), and `idle` is what herdr reports for that, so nothing has told you until now. Claude Code prints the same line when a "
    + "PERSON presses Esc: if you were stopped on purpose, say so on the row and stop.\n"
    + "OTHERWISE RESUME WHERE YOU LEFT OFF. This is a plain prompt and NOTHING WAS CLEARED: your context is intact. THE ROW IS THE STATE: re-read the "
    + "row you hold and its pull request, run `git status` and `git log origin/main..HEAD` in your worktree, then continue what you were "
    + "doing. If it is already finished, say so on the row and stop.";
}
