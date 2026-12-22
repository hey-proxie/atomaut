/**
 * Split out of `src/wake/merge-queue-wait.ts` so every part stays within 500 lines (max-lines burndown, module 35 declarations).,Moved: CLAIM_ORDERS_FILE, ESCALATION_LABEL, EscalationTarget, FILED_STUCK_ROW_LABELS, HOST_LOAD_ENV, MERGE_QUEUE_WAIT_LIMIT_MS, SPARE_CLAIM_BOUND_MS, START_BUDGET_REFUSAL, STUCK_SUBJECT, claimOrdersIn, claimOrdersPath, clearBeforeOrder, deferralAges, instanceCounts, isSpareRole, labelRemoval, lastLabelEvent, outageOf, readDeferralHistory, readHostLoad, readLedgerDeliveries, readTextOrNull, recordEscalation, removeVoided, rowComments, sayCouldNotEscalate, sayPlaced, sessionStateOf, spareDecision, spareEntries, spareInstances, spareRoles, stalledOrdersOf, stuckRowOf, stuckSubjectOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { loadavg, availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { transcriptCounts } from "../engineer-escalation.ts";
import { ANSWER_PREFIX } from "../waiting-condition.ts";
import { rows } from "../plugins/rows.ts";
import { roleBriefPath } from "../project-roles.ts";
import { OUT_OF_RELEASE_LABEL } from "../project-vocabulary.ts";
import { PARKED_LABEL } from "../wait-condition.ts";
import { familyMember } from "../arm-pr.ts";
import { firstLine, herdrReason } from "../herdr-agents.ts";
import { DEFERRAL_LOG_FILE, recordEndedDeferrals } from "../deferral-log.ts";
import { NO_CLEAR_FIELD } from "./session-endings.ts";
import { START_BUDGET_DEFERRED } from "./pull-request-spawn-orders.ts";
import { WAKEABLE, defaultRun, type SpareInstance } from "./exit-and-limits.ts";
import { handoffBacklog, prepareContext, readAgent } from "./fyi-queue.ts";
import { ESCALATED, RESET, VOIDED, ledgerKeyOf, sessionsFile } from "./seat-reset.ts";
import {
  CONTEXT_ACTION, MAX_DELIVERIES, NO_CLOCK, TRANSCRIPT_READER, newestTranscriptRead,
  type ClaimOrders, type HostLoad, type OrderClock,
} from "./fyi-delivery-and-limits.ts";
import { attempt } from "../lib/attempt.ts";

/**
 * HOW LONG A ROW MAY WAIT FOR A PULL REQUEST IN THE MERGE QUEUE BEFORE IT IS "NOWHERE TO GO" AFTER ALL: AN HOUR. One wait was measured, not a
 * distribution: agent-org#545 was enqueued 20:39:43Z and merged 20:44:45Z on 2026-10-09, five minutes (read off the row's comments, #4524). An hour is
 * twelve times that, so a PR that is still queued after it is stuck and is a fault like any other, not a wait.
 */
export const MERGE_QUEUE_WAIT_LIMIT_MS = 60 * 60 * 1000;

/**
 * agent-org#1025: `<causeKey>: <whatever routed it>; deferred: this tick's agent starts have used their start budget (...)`. A WAIT, never a fault: the order was not
 * dropped and nothing was started for it, so the next tick offers it again. It has CAPACITY's half-hour limit, so a start that is slow on every tick for
 * thirty minutes is still reported as "nowhere to go". No `;` inside the capture.
 */
export const START_BUDGET_REFUSAL = new RegExp(String.raw`^(\S+): .*; (${START_BUDGET_DEFERRED}[^;]*)$`);

/**
 * When each currently-deferred causeKey was FIRST deferred, remembered across ticks in `path` (`key<TAB>ms`, one per line, beside the ledger).
 *
 * A derived order has no queue time to read an age from (the gate re-derives it every tick), so the age of a busy-seat wait is the time since
 * this file first saw it. A key no longer deferred is DROPPED, so an order that was delivered and later deferred again starts a new wait rather
 * than inheriting the old one. A missing file is no history; an unreadable or malformed one is NOT (`endedRuns`' rule): a wrong age would either
 * hide a stuck order or accuse a healthy one.
 *
 * @param path the deferral history file the ages are remembered in
 * @param keys the causeKeys deferred THIS tick
 * @param now the current time, epoch ms
 * @param [io] the seams the history is read and written through, and the ledger an ended deferral is checked against
 * @param io.read reads the history file
 * @param io.write writes the history file
 * @param io.ledgerPath `ledgerPath` is the delivery ledger an ended deferral is checked against (#3510)
 * @returns each of `keys` to how long (ms) it has been deferred, 0 for one first seen now
 */
export function deferralAges(path: string, keys: string[], now: number, { read = readFileSync, write = writeFileSync, ledgerPath = undefined }: { read?: typeof readFileSync; write?: typeof writeFileSync; ledgerPath?: string; } = {}): Map<string, number> {
  const since = readDeferralHistory(path, read);
  const kept = new Map(keys.map((key) => [key, since.get(key) ?? now]));
  mkdirSync(dirname(path), { recursive: true });
  // #3510: a span that ENDED is appended to the durable log first (see `recordEndedDeferrals`); a caller with no ledger has no way to say `delivered`, so it keeps no log.
  if (ledgerPath) recordEndedDeferrals({ logPath: `${dirname(path)}/${DEFERRAL_LOG_FILE}`, previous: since, current: kept, deliveries: () => readLedgerDeliveries(ledgerPath, read), now });
  write(path, [...kept].map(([key, at]) => `${key}\t${at}\n`).join(""));
  return new Map(keys.map((key) => [key, now - (kept.get(key) as number)]));
}

/**
 * The file {@link deferralAges} keeps, read and not written: each causeKey to the epoch ms it was FIRST deferred. A missing file is no history; a malformed
 * one THROWS, for the reason {@link deferralAges} gives.
 */
export function readDeferralHistory(path: string, read: typeof readFileSync = readFileSync): Map<string, number> {
  const since: Map<string, number> = new Map();
  try {
    String(read(path, "utf8")).split("\n").forEach((line) => {
      if (line.trim() === "") return;
      const [key, at] = line.split("\t");
      if (!/^\d+$/.test(at ?? "")) throw new Error(`wake: ${path} has a line that is not "<causeKey>\\t<ms>": ${line.slice(0, 120)}`);
      since.set(key, Number(at));
    });
  } catch (err) {
    if ((err as any)?.code !== "ENOENT") throw err;
  }
  return since;
}

/**
 * #3448: THE ORDERS A TICK HAS WAITING ON A BUSY SESSION, AS THE STALL SIGNAL READS THEM -- the deferred derived orders and the standing seats' queues. PURE.
 *
 * A DEFERRED KEY COUNTS ONLY IF THE GATE EMITTED IT THIS TICK (`emitted`): `wake-deferred` is rewritten by the tick that reaches `finishTick`, and a tick with
 * nothing to deliver exits first and leaves the last file behind, so an order delivered since would otherwise be read as still waiting and its age as a stall.
 * NOT `org-health` ORDERS, whose own deferral would otherwise name the signal in the signal about it and mint a new key (so a new delivery) every tick.
 * NOT `engineers/...`, a ready row waiting for a free seat: it has its own, measured bound ({@link CAPACITY_WAIT_LIMIT_MS}, #3266) and "no engineer is idle" is
 * `ceo`'s question about capacity, not a stall.
 *
 * A QUEUE COUNTS ONLY FOR A STANDING SEAT (`standing`): a spawned instance mid-turn on its row for an hour is working, and its inbox is read when it finishes.
 * A standing seat is never between tasks while it works, which is what makes its oldest queued order a stall and not a wait (#3448: `ceo` held three, oldest 28 min).
 */
export function stalledOrdersOf({ deferredSince, emitted, backlog, standing, now }: { deferredSince: Map<string, number>; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; standing: Set<string>; now: number; }): import("../org-health/overdue-readings.ts").StalledOrder[] {
  const deferred = [...deferredSince]
    .filter(([key]) => emitted.has(key) && !key.includes("/org-health/") && !key.startsWith("engineers/"))
    .map(([key, since]) => ({ kind: ("deferred" as const), name: key, since }));
  const queued = backlog.filter((b) => standing.has(b.session))
    .map((b) => ({ kind: ("queue" as const), name: b.session, since: now - b.oldestMs }));
  return [...deferred, ...queued];
}

/**
 * A TRIPPED BREAKER MUST REACH A SESSION, NOT A JOURNAL.
 *
 * `MAX_DELIVERIES` is a circuit breaker and the reasoning behind it is sound -- an unresolvable cause
 * would otherwise burn a `sonnet`/`high` turn every twenty minutes forever. What was missing is the half
 * every real breaker has: TRIPPING RAISES AN ALARM. This one wrote `STUCK <key>` to stderr in a systemd
 * journal and stopped.
 *
 * MEASURED 2026-09-21: `ceo/lane-backlog-unpromoted/row-1234` and `ceo/chairman-blocked/0` both tripped.
 * The tick printed `STUCK` every two minutes for over half an hour. `ceo` had two live questions it
 * could no longer be asked, every session read idle, and THE ONLY THING THAT NOTICED WAS THE CHAIRMAN
 * SAYING "the AI agents have all stopped completely".
 *
 * `answer:ceo` IS THE DESTINATION (#2636), NOT `needs:chairman`. A stuck row is a row the SESSIONS could not clear,
 * which is `ceo`'s to unstick; `needs:chairman` now means only what the chairman alone can do (an account, admin,
 * money, a legal act) or a choice `ceo` cannot make, and a briefing that exists to be short. `answer:<session>` is
 * the org's own "a named session owes an answer here": the `answer-owed` cause delivers it (`answerOrders`), removing
 * the label IS the act of answering, and `ESCALATION_LABEL` is set by nobody but this function.
 *
 * THE READER SEES EVERY PLACE THE LABEL CAN SIT (`rowsOwingAnswers`): open issues, `readPrs`'s open PRs, closed ISSUES still
 * owing (#2202) and pull requests that are no longer open, merged or closed unmerged (#2641, `readClosedAnswerRows`).
 * `gh issue edit` accepts a PR number for labels, so both subjects `stuckRowOf` yields can be labelled, and
 * `trunkRedOrders` names the MERGED pull request as its subject: a red `main` nobody fixes lands its `answer:ceo` on a
 * merged PR, which the reader now asks for by label name. Until #2641 that label was set and read by nothing;
 * `needs:chairman` never reached that case either (`readChairmanBlocked` is `issue list --state open`).
 *
 * SUBJECT-DERIVED, because a causeKey is not a row. `row-1234` and `pr-1837` carry their number; a
 * subject like `chairman` or `ready-queue` names no row and cannot be labelled, so it is reported and
 * skipped rather than guessed at -- labelling the wrong row would be worse than labelling none.
 *
 * A DECLARED CODE REPOSITORY'S RED ESCALATES BY A ROW FILED IN THE PRIMARY'S TRACKER, NOT BY A LABEL (#3086). Its subject
 * carries the repository's key (`pr-agent-org#56`, or `trunk-agent-org-<sha8>` when no merged pull request is known:
 * `trunkRedOrders`, #3079), and the bare number would label the primary's own #56, so {@link stuckRowOf} still answers
 * `null` for it. The place the escalation must land is one `ceo` READS, and the two candidates were measured against
 * the reader: a label on the merged atomaut pull request sits where `readClosedAnswerRows` never looks (it asks the
 * primary's repository only, for a code-only scope as for any other), so it would be set and read by nobody, which is the
 * state #2641 ended for the primary. An OPEN ISSUE carrying `answer:ceo` in the primary's tracker is read by every
 * tick's `answer-owed` cause with no change to the reader. Filing costs one issue per stuck red, once (the ledger, and
 * {@link fileRepositoryRow}'s own look for an open one when the ledger could not be written), and it is the only
 * half that works for the `trunk-<key>-<sha8>` subject, which names no pull request at all.
 *
 *  @returns the row to label, or `null` when the key names none
 */
export function stuckRowOf(causeKey: string): number | null {
  const subject = stuckSubjectOf(causeKey);
  return subject?.repoKey === "" ? subject.number : null;
}

/**
 * `row-<n>`, `pr-<n>` or `pr-<key>#<n>` (a pull request or row), `epic-<n>` or `epic-<key>#<n>` (an epic: `epic-finished` and
 * `epic-unfiled` subject it so, #4044), or `trunk-<key>-<sha8>` (a red with no merged pull request known).
 */
const STUCK_SUBJECT = /\/(?:(?:row|pr|epic)-(?:([a-z][\w-]*)#)?(\d+)|trunk-([a-z][\w-]*)-([0-9a-f]{8}))(?:\/|$)/;

/**
 * What a cause key's subject names: the primary's row (`repoKey` empty), a pull request of a keyed repository, or a keyed
 * repository's red with no pull request. `null` when it names none.
 */
export function stuckSubjectOf(causeKey: string): { repoKey: string; number: number | null; sha8: string | null; } | null {
  const match = STUCK_SUBJECT.exec(String(causeKey ?? ""));
  if (match === null) return null;
  return { repoKey: match[1] ?? match[3] ?? "", number: match[2] === undefined ? null : Number(match[2]), sha8: match[4] ?? null };
}

/**
 * The label a stuck cause's row is escalated with: `ceo` owes an answer there (#2636). Not `CHAIRMAN_LABEL`, which
 * is for a wait only a person can end and is set by nobody automatically.
 */
export const ESCALATION_LABEL = `${ANSWER_PREFIX}ceo`;

/**
 * The escalation's row placed -- the primary's row labelled, or a repository's row filed -- and the escalation said.
 * @param place the ref, where the escalation lands, and the seams
 * @param place.ref the row's ref
 * @param place.target where the escalation lands
 * @param place.run the seam `gh` calls run through
 * @param place.log the seam a line is said through
 * @returns the row placed, numbered or not
 */
export function sayPlaced({ ref, target, run, log }: { ref: string; target: EscalationTarget; run: (args: string[]) => string; log: (line: string) => void; }): { row: number | null; } {
  const row = target.place(run);
  log(`ESCALATED ${ref} -> ${ESCALATION_LABEL} (cause offered ${MAX_DELIVERIES}+ times, still true)\n`);
  return { row };
}

/**
 * A refused escalation said: the row is not labelled and not recorded, so the next tick tries again.
 * @param refusal the ref, what was thrown, and the seam the line is said through
 * @param refusal.ref the row's ref
 * @param refusal.err what the escalation threw
 * @param refusal.log the seam a line is said through
 * @returns `null`, so the caller ends the line without recording it
 */
export function sayCouldNotEscalate({ ref, err, log }: { ref: string; err: any; log: (line: string) => void; }): null {
  log(`COULD NOT ESCALATE ${ref}: ${String(err?.message ?? err).split("\n")[0].slice(0, 90)}\n`);
  return null;
}

/** Where a stuck cause's escalation lands: the ref it is said by, the primary's row when it is a label, a filed row's title, and the call that places it. */
export type EscalationTarget = { ref: string; row: number | null; title: string | null; place: (run: (args: string[]) => string) => number | null; };

/**
 * The labels a stuck-cause row is BORN with (#4727), in one `issue create` so no reader sees it between states: the wait (`answer:ceo`, which
 * removing is the answer), the one state label (`parked`: the org counts a row in exactly one state, #3942) and the release declaration
 * (`out-of-release`: the primary has no milestone for a row the tick files, and a row with neither is the state `board-data` forbids).
 */
export const FILED_STUCK_ROW_LABELS = [ESCALATION_LABEL, PARKED_LABEL, OUT_OF_RELEASE_LABEL];

/**
 * The target session's state as herdr reports it, read the way {@link notReadyWhy} reads an agent, or why it could not be read. Never throws: the
 * state is context in a comment and its absence must not stop the escalation.
 */
export function sessionStateOf(session: string, run: (args: string[]) => string = defaultRun) {
  if (session === "engineers") return "a pool, not a session";
  try {
    return readAgent(run, session).status;
  } catch (err: any) {
    return `unreadable (${herdrReason(err)})`;
  }
}

/**
 * When the escalation label last came off the row and who took it off, or `null` when its last event is not a removal (it is on the row, or never was).
 */
export function labelRemoval(row: number, run: (args: string[]) => string): { at: number; by: string; } | null {
  const last = lastLabelEvent(row, run);
  return last === null || last.event !== "unlabeled" ? null : { at: last.at, by: last.by };
}

/**
 * The escalation label's last event on the row, `null` when it never had one.
 */
export function lastLabelEvent(row: number, run: (args: string[]) => string): { event: string; at: number; by: string; } | null {
  return rows().lastLabelEventOf({ number: row, label: ESCALATION_LABEL, run });
}

/**
 * Every comment on the row as `{ id, login, at, marked }`, `marked` being "carries `marker`".
 */
export function rowComments(row: number, marker: string, run: (args: string[]) => string): { id: number; login: string; at: number; marked: boolean; }[] {
  return rows().markedCommentsOf({ number: row, marker, run });
}

/**
 * Why the session a cause was addressed to cannot answer now, or `null`. A key opens with that session; `engineers` is
 * the pool and names none.
 */
export function outageOf(key: string, unavailable: (label: string) => string | null): string | null {
  const session = key.split("/")[0];
  return session === "engineers" ? null : unavailable(session);
}

/**
 * Write down that `key` was escalated. A ledger that cannot be written (ENOSPC took the host's tools for three hours
 * on 2026-09-25) means the next tick labels again, so that is said rather than swallowed.
 */
export function recordEscalation(key: string, ref: string, record: (key: string) => void, log: (line: string) => void) {
  const recorded = attempt(() => record(key));
  if (!recorded.ok) {
    log(`COULD NOT RECORD the escalation of ${ref}, so the next tick labels it again: `
      + `${String((recorded.error as any)?.message ?? recorded.error).split("\n")[0].slice(0, 90)}\n`);
  }
}

/**
 * #4630: THE SAME NEWEST TRANSCRIPT, READ FOR HOW MANY TURNS AND COMPACTIONS A SESSION HAS HAD ({@link transcriptCounts}); `null` when no transcript names it. A count a
 * transcript could not give is `null` inside the answer, never zero: the escalation treats a figure it could not read as one that has not reached its cap.
 */
export function instanceCounts(label: string, root: string = join(process.env.HOME ?? "", ".claude", "projects"), reader: { readText: (file: string) => string; readHead: (file: string) => string; } = TRANSCRIPT_READER): { turns: number | null; compactions: number | null; } | null {
  return newestTranscriptRead(label, root, reader, transcriptCounts);
}

/**
 * {@link prepareContext} in the shape #2483 gave its callers, which the tests that pin that behaviour still read: `sent` is "cleared",
 * so a compacted or kept seat reads the same to every caller that only asks whether to send the first-contact preamble.
 */
export function clearBeforeOrder(run: (args: string[]) => string, label: string, sleep?: (ms: number) => void, contextRoot?: string, sessions: string | URL = sessionsFile(), clock: OrderClock = NO_CLOCK): { sent: boolean; refusal: string | null; } {
  const { action, refusal } = prepareContext(run, label, { sleep, contextRoot, sessions, clock });
  return { sent: action === CONTEXT_ACTION.CLEARED, refusal };
}

/**
 * A run may name the 1-minute load instead of reading it, which is what lets a test drive the wake ENTRY (a subprocess) without being
 * refused by the load of the machine it runs on -- the seam `A11Y_MEMINFO_PATH` is for the memory hold. The host never sets it.
 */
export const HOST_LOAD_ENV = "A11Y_HOST_LOAD";

/** @returns what the tick reads of this host: the production seam `deliver` is handed (#3560). */
export function readHostLoad(env: Record<string, string | undefined> = process.env): HostLoad {
  const named = Number(env[HOST_LOAD_ENV]);
  return { load: env[HOST_LOAD_ENV] ? named : loadavg()[0], cores: availableParallelism() };
}

/**
 * Where the arm of each new per-row worker and every continuation are written: a file BESIDE the wake ledger, one JSON object per line. NOT A LINE IN
 * THE LEDGER ITSELF, because every reader of that file splits a line on tabs and reads the first field as a cause key, so a line of another shape would
 * be counted as a cause (`deliveryCounts`) and could be taken for a marker; the ledger's directory is still the one place a report looks.
 */
export const CLAIM_ORDERS_FILE = "claim-orders";

export function claimOrdersPath(ledgerPath: string) {
  return `${dirname(ledgerPath)}/${CLAIM_ORDERS_FILE}`;
}

/**
 * THE CLAIM-ORDERS RECORD, READ: how many gate orders each claim has been sent, and the way to write the next line. A line that does not parse is SKIPPED
 * WITH A WARNING, not dropped silently: a skipped continuation undercounts, which lets a claim take one more order than the cap, and the warning is how
 * that is seen. NUL bytes are PADDING, not content: a power loss or an fs crash can leave a run of them before an entry that was written whole (#1065), so
 * they are stripped before the line is parsed, and a line that is only padding is skipped without a warning. A missing file is an empty record; any other
 * read failure propagates.
 */
export function claimOrdersIn(path: string, { read = readFileSync, append = appendFileSync, warn = (line) => process.stderr.write(line) }: { read?: typeof readFileSync; append?: typeof appendFileSync; warn?: (line: string) => void; } = {}): ClaimOrders {
  const counts: Map<string, number> = new Map();
  let raw = "";
  try {
    raw = String(read(path, "utf8"));
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw new Error(`cannot read ${path}`, { cause: err });
  }
  for (const line of raw.split("\n").filter(Boolean)) {
    const text = line.replaceAll("\0", "");
    if (text.trim() === "") continue;
    const counted = attempt(() => {
      const entry = JSON.parse(text);
      if (entry.kind === "continuation") counts.set(entry.claim, (counts.get(entry.claim) ?? 0) + 1);
    });
    if (!counted.ok) warn(`claim-orders: skipped an unreadable line in ${path} (${firstLine(counted.error)}); its claim may be undercounted\n`);
  }
  return { counts, append: (entry) => append(path, `${JSON.stringify(entry)}\n`) };
}

/**
 * The engineer roles `sessions.json` MARKS spare, in file order: the only roles this file ever ends a process
 * for. READ, NOT TYPED, for #2279's reason -- a second copy of the list drifts -- and a ROLE fact rather than
 * an instance one, so `_rolesNotProcesses` stands. THE ADDRESSES IT NAMES ONLY (#2403): a family is not in this
 * list, its members are found among the running processes ({@link spareInstances}).
 *
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function spareRoles(path: string | URL = roleBriefPath("sessions.json").absolute): string[] {
  return spareEntries(path).addresses;
}

/**
 * The spare instances that EXIST: the marked addresses that hold a process, and every process whose label is a
 * member of a marked family (#2403). What the teardown ends from -- a family has no list to walk, so the
 * agents are where its members are found.
 *
 *
 * @param agents the running processes whose labels are matched against the roster's marked families
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function spareInstances(agents: { label: string; }[], path: string | URL = roleBriefPath("sessions.json").absolute): string[] {
  const { addresses, families } = spareEntries(path);
  const labels = agents.map((a) => a.label);
  return [...new Set([...addresses, ...labels.filter((label) => familyMember(label, families) !== null)])];
}

/**
 * Is this address a SPARE engineer role -- marked `spare` in the roster, by name or as a member of a marked family?
 * The one question the router's pool and `row-claim`'s second-row refusal both ask (#2407), answered from the FILE and
 * not from a process list, so it holds for an address that has no process yet. A standing engineer is not one.
 *
 *
 * @param label the address asked about
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function isSpareRole(label: string, path: string | URL = roleBriefPath("sessions.json").absolute): boolean {
  const { addresses, families } = spareEntries(path);
  return addresses.includes(label) || familyMember(label, families) !== null;
}

/**
 *
 * @returns the spare roles the file marks:
 *   the addresses it names, and the families it declares
 */
function spareEntries(path: string | URL): { addresses: string[]; families: { prefix: string; from: number; }[]; } {
  const { live } = (JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, spare?: boolean, family?: { prefix: string, from: number } }[] });
  const spares = live.filter((s) => s.role === "engineer" && s.spare === true);
  return {
    addresses: spares.filter((s) => s.family === undefined).map((s) => s.name),
    families: spares.flatMap((s) => (s.family === undefined ? [] : [s.family])),
  };
}

/**
 * How long a spawned instance may sit idle without ever holding a row before the cycle counts as FAILED.
 * Generous on purpose: the instance's first turn is reading the order, the row and its own worktree, and an
 * idle reading inside it is not yet a defect.
 */
export const SPARE_CLAIM_BOUND_MS = 30 * 60 * 1000;

/**
 * Whether a present spare instance is ended this tick, and if not, why not.
 *
 * `held` IS WHAT IS HELD NOW AND `instance.rows` IS WHAT WAS EVER HELD, and the rule needs both: "holds no open
 * row" is true of an instance that has not claimed yet, which is in its FIRST TURN, so it alone would end
 * every spare the moment it was spawned. The rule is "has held a row, holds none now, and is idle".
 *
 * `idle` OR `done`, the two states `WAKEABLE` already names: herdr says `done` for a finished turn nobody has
 * looked at yet, and a spare parked there would otherwise never end. `working` is mid-turn, `blocked` is stopped
 * on a question whose text is the only record of it (`blockedSessions`), and `unknown` is not known to be
 * anything -- none of the three is ended.
 *
 * `paneless` (agent-org#1413, #1519) is herdr saying the seat's PANE is gone: no turn can be running in it, and its
 * status will read `unknown` for ever, so it is never "between turns". Its rows are the only account left, and it
 * ends exactly as an idle spare does -- holds no open row, has held one, and every row it held is read CLOSED
 * (`rowsClosed`). A row GitHub could not read is not closed, so it keeps the seat listed.
 *
 * AN INSTANCE THAT NEVER CLAIMS IS ENDED TOO, and RECORDED AS A FAILURE rather than silently: it holds a role's
 * address and does nothing with it. The verdict says `failed`; the caller writes the line.
 */
export function spareDecision({ status, instance, held, now, claimBoundMs = SPARE_CLAIM_BOUND_MS, paneless = false, rowsClosed = false }: { status: string; instance: SpareInstance; held: number[]; now: number; claimBoundMs?: number; paneless?: boolean; rowsClosed?: boolean; }): { end: false; why: string; } | { end: true; failed?: string; } {
  if (paneless) {
    if (held.length > 0) return { end: false, why: `holds ${held.map((n) => `#${n}`).join(", ")}` };
    if (instance.rows.length === 0) return { end: false, why: "paneless, and it never held a row" };
    if (!rowsClosed) return { end: false, why: "paneless, and a row it held is not read CLOSED" };
    return { end: true };
  }
  if (!WAKEABLE.includes(status)) return { end: false, why: `${status}: not between turns` };
  if (held.length > 0) return { end: false, why: `holds ${held.map((n) => `#${n}`).join(", ")}` };
  if (instance.rows.length > 0) return { end: true };
  const waited = now - instance.spawnedAt;
  if (waited < claimBoundMs) return { end: false, why: "has not claimed a row yet (first turn)" };
  return { end: true, failed: `never claimed a row in ${Math.round(waited / 60_000)} minutes` };
}

/**
 * Every cause delivery on the ledger, oldest first, as `{ at, key, session }` -- with a VOIDED delivery taken back. The session is the
 * RECORDED RECIPIENT when there is one (a pool order's key names `engineers`), else the key's first segment: the addressee the delivery
 * went to, which is who a restart may have killed it for.
 */
export function readLedgerDeliveries(path: string, read: typeof readFileSync = readFileSync): { at: number; key: string; session: string; }[] {
  const raw = readTextOrNull(path, read);
  if (raw === null) return [];
  const kept: { at: number; key: string; session: string; }[] = [];
  for (const line of raw.split("\n")) {
    const fields = line.trim().split("\t");
    const at = Number(fields[0]);
    const key = fields.length < 2 ? "" : ledgerKeyOf(fields.slice(1).join("\t"));
    if (!Number.isFinite(at) || !key) continue;
    if (key.startsWith(`${VOIDED}\t`)) removeVoided(kept, key.slice(VOIDED.length + 1), Number(fields[3]));
    else if (!key.startsWith(`${RESET}\t`) && !key.startsWith(`${ESCALATED}\t`)) {
      const recipient = fields[2] !== undefined && fields[2] !== "" && fields[2] !== NO_CLEAR_FIELD ? fields[2] : null;
      kept.push({ at, key, session: recipient ?? key.split("/")[0] });
    }
  }
  return kept;
}

/** Take the VOIDED delivery (matched by key and time) out of a delivery list. */
function removeVoided(kept: { at: number; key: string; }[], key: string, at: number) {
  const index = kept.map((d) => d.key === key && d.at === at).lastIndexOf(true);
  if (index !== -1) kept.splice(index, 1);
}

/** A file's text, `null` when it does not exist -- and a THROW for any other failure: an unreadable file is not an empty one. */
export function readTextOrNull(path: string, read: typeof readFileSync) {
  try {
    return String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return null;
    throw err;
  }
}
