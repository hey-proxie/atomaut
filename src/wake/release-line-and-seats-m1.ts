/**
 * Split out of `src/wake/release-line-and-seats.ts` so every part stays within 500 lines (max-lines burndown, module 25 declarations).,Moved: ClaimHold, activeDrain, childRefusalLine, claimHold, consecutiveClean, drainInForce, drainedRoles, firstOverlap, inMergeQueue, installOfClaimLine, isReleaseLine, keyedClone, layoutUnder, prLabel, rerunRedOnServerError, rowOfOrder, sayClaimRefusal, sayOnChairmanRow, sayToolchainRefusal, spawnClaimability, startAbsentSeats, startSeat, tickAnswerOf, verdictLine, worktreeToolchainReason. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { type CiFailure, type Gh } from "../ci-failure-class.ts";
import { CI_RERUN_LEDGER_FILE, rerunLedgerLine, rerunRedOn5xx } from "../ci-rerun-on-5xx.ts";
import { redRunOfHead, rerunFailedJobsOf } from "../ticket-port/ci-reads.ts";
import { readWithFirstWaveTogether, runBatch } from "../work-gate/reads/read-memo-and-exit.ts";
import {
  HOME_CHECKOUT, homeProjectDeclaration, settingsFileFromCheckout,
} from "../project-config.ts";
import { REPO } from "../project-identity.ts";
import { lookupBlockedByEdge, blockedByEdgeReason } from "../row-claim/blocked-by-edge-rule.ts";
import {
  fileOverlapReason, lookupMyRegionFiles, lookupOpenPrFiles,
} from "../row-claim/file-overlap-rule.ts";
import {
  readAgents, listingIsComplete, absentSeats, REFUSAL_EXCERPT, firstLine, herdrReason,
  agentStartArgs, openPane, closedNote,
} from "../herdr-agents.ts";
import { persistentEntries, type PersistentEntry } from "../project-roles.ts";
import { rows } from "../plugins/rows.ts";
import type { SpareCycle } from "./fyi-delivery-and-limits.ts";
import { sessionsFile } from "./seat-reset.ts";
import { defaultGh, defaultRun, guardedGh, rowMention, type RowRef } from "./exit-and-limits.ts";
import {
  START_BUDGET_MS, rowRefOfOrder, spawnEnvironment, startBudgetOf, type ClaimRefused,
  type ToolchainGate,
} from "./pull-request-spawn-orders.ts";
import { MERGE_QUEUE_WAIT_PHRASE, readSpareCycles } from "./session-endings.ts";
import { PRIMARY_CHECKOUT, trackerRepositoryOf } from "./fyi-queue.ts";
import { rowComments } from "./merge-queue-wait.ts";
import { reviewCloneOf } from "./reviewer-tokens-and-checkouts.ts";
import { attempt } from "../lib/attempt.ts";
import { seatFirstPrompt, seatStartFlags } from "../ticket-mode/liaison/seat-launch.ts";

/**
 * THE TICK'S FIRST STEP FOR A PERSISTENT SEAT (#3539): start every seat the roster marks persistent that herdr does not list. A seat that is
 * PRESENT, in any status, gets no write at all -- no prompt, no clear, no second workspace -- because a second start is two seats with one name.
 *
 * IT STARTS NOTHING WHEN IT CANNOT TELL. An unreadable roster or herdr, and a listing that is not the whole org ({@link listingIsComplete}: a
 * partial list reads every seat absent, the failure {@link readAgents}'s own header describes), each become a line and no write; the line
 * repeats on the next tick and `host:check` names the same seat, which is what makes the gate offer it. A seat whose start was refused repeats
 * the same way, and nothing is left half-open.
 *
 * THE STARTS SHARE THE TICK'S START BUDGET (agent-org#1052, the budget agent-org#1025 put on `deliver`). After a herdr restart every seat reads
 * absent, and each `agent start` may wait its whole 30 s, so N seats would hold the `seats` phase for N x 30 s. A seat whose start would BEGIN with the
 * budget spent is left absent and named `SEATS DEFERRED`; the next tick reads it absent again and starts it, so no queue is kept.
 *
 *
 * @returns one line per seat acted on, deferred or not checked, `[]` when every persistent seat is present
 */
export function startAbsentSeats({ run = defaultRun, env = spawnEnvironment(), checkout = HOME_CHECKOUT, sessionsPath = sessionsFile(), now = Date.now }: { run?: (args: string[]) => string; env?: Record<string, string>; checkout?: string; sessionsPath?: string | URL; now?: () => number; } = {}): string[] {
  let seats;
  try {
    seats = persistentEntries(sessionsPath);
  } catch (err) {
    return [`SEATS NOT CHECKED: the roster could not be read (${herdrReason(err)}), so no persistent seat was looked for.`];
  }
  const agents = readAgents(run);
  if (agents === null) return ["SEATS NOT CHECKED: herdr could not be asked, so no persistent seat was looked for or started."];
  const absent = new Set(absentSeats(seats.map((s) => s.name), agents));
  if (absent.size === 0) return [];
  if (!listingIsComplete(agents)) {
    return [`SEATS NOT STARTED: ${[...absent].join(", ")} read absent, but herdr's listing does not show the standing panes, so it may be partial; `
      + "a start now could be a second seat under one name."];
  }
  // agent-org#1052: ONLY `agent start` IS TIMED, so the readings and the pane open around each start cost the budget nothing.
  const starts = startBudgetOf(now);
  const startRun = starts.timed(run);
  const lines: string[] = [];
  for (const seat of seats.filter((s) => absent.has(s.name))) {
    if (starts.hold() !== null) {
      lines.push(`SEATS DEFERRED: ${seat.name} waits for the next tick: this tick's agent starts have used their ${START_BUDGET_MS / 1000} s start budget.`);
      continue;
    }
    lines.push(startSeat(startRun, seat, { env, checkout }));
  }
  return lines;
}

/**
 * Start ONE absent seat: a workspace labelled with its name in the project checkout, the agent from its brief, and herdr read back that the
 * seat is listed. A start herdr refuses closes the workspace it opened ({@link closedNote}, as {@link openPane} does for its own), because a
 * labelled workspace with no agent is `unknown` to every tick and would make the seat look present while nothing answers.
 *
 *
 *
 * @returns the line the tick prints
 */
function startSeat(run: (args: string[]) => string, { name, brief, refusal, ...launch }: PersistentEntry, { env, checkout }: { env: Record<string, string>; checkout: string; }): string {
  if (refusal !== undefined) return `SEAT NOT STARTED ${name}: ${refusal}`;
  if (brief === undefined) return `SEAT NOT STARTED ${name}: its roster entry names no brief, and a seat is started from its brief.`;
  // A SECOND READING AT THE WRITE: one complete-looking listing finding a label absent is never enough ({@link listingIsComplete}), and a
  // second seat under one name is the failure. It narrows the window to the instant between this read and the create; it does not close it.
  const again = readAgents(run);
  if (again === null || !listingIsComplete(again)) return `SEAT NOT STARTED ${name}: herdr's listing could not be confirmed at the moment of the start, so it was left for the next tick.`;
  if (again.some((a) => a.label === name)) return `SEAT NOT STARTED ${name}: herdr lists it on a second reading, so it is present and nothing was written.`;
  const pane = openPane(run, name, env, checkout);
  if ("refusal" in pane) return `SEAT NOT STARTED ${name}: ${pane.refusal}`;
  try {
    run(agentStartArgs(name, "claude", pane.pane, [seatFirstPrompt(name, settingsFileFromCheckout(brief)), ...seatStartFlags(launch)]));
  } catch (err) {
    return `SEAT NOT STARTED ${name}: herdr refused to start it (${herdrReason(err)})${closedNote(run, pane.workspace)}`;
  }
  const listed = readAgents(run)?.some((a) => a.label === name) === true;
  return listed ? `SEAT STARTED ${name} (workspace ${pane.workspace}, in ${checkout}), and herdr lists it.`
    : `SEAT STARTED ${name} (workspace ${pane.workspace}) but herdr does not list it on read-back: look at the workspace before the next tick, which would start a second.`;
}

/**
 * The JSON line the self-test child printed as its answer, or `null` when the child exited non-zero or its last line is not JSON. PURE.
 * @param child the finished self-test child
 */
export function tickAnswerOf(child: ReturnType<typeof spawnSync>): { lines?: string[]; report?: string | null; } | null {
  const lastLine = String(child.stdout ?? "").trim().split("\n").at(-1) ?? "";
  try {
    return child.status === 0 ? JSON.parse(lastLine) : null;
  } catch {
    return null;
  }
}

/**
 * The line that says the self-test child's run could not be read: its error when it has one, else its exit and the first line of its stderr.
 * @param child the finished self-test child, whose answer could not be read
 */
export function childRefusalLine(child: ReturnType<typeof spawnSync>): string {
  return `MESSAGING SELFTEST NOT RUN: ${child.error ? herdrReason(child.error) : `exit ${child.status}, ${String(child.stderr ?? "").trim().split("\n")[0] || "no message"}`}`;
}

/**
 * The roles the drain holds back RIGHT NOW: the file's drained roles while {@link drainInForce}, none once a
 * cycle failed. The one reader `route`, the spawn and `row-claim` all take, so they cannot disagree.
 *
 * @param paths the cycle ledger, the sessions file and the reader
 * @param paths.cycles the ledger file ({@link sparePathsFrom})
 * @param paths.sessions the sessions file, `sessionsFile()` by default
 * @param paths.read the reader of the ledger, `readFileSync` by default
 */
export function activeDrain({ cycles, sessions = sessionsFile(), read = readFileSync }: { cycles: string; sessions?: string | URL; read?: typeof readFileSync; }): string[] {
  return drainInForce(readSpareCycles(cycles, read)) ? drainedRoles(sessions) : [];
}

/**
 * Is the drain in force, given the cycle ledger (oldest first)?
 *
 * IT LIFTS ITSELF ON A FAILED CYCLE, which is the chairman's safety condition for having no fixed cap: the drain
 * is in force only while the NEWEST line is clean, so one failure hands the standing three their claims back
 * with nobody's edit. Re-arming it is `ceo`'s and is an edit to `sessions.json`.
 *
 * AN EMPTY LEDGER KEEPS IT IN FORCE. Nothing has failed, and nothing else would ever start the count: with the
 * drain off until a first line existed, the standing three would take every row and no cycle would be run.
 * (`spawn:cycles` still refuses to print that as a count -- the two questions are different.) A line that could
 * not be parsed reads as a failure (`readSpareCycles`), so a corrupt ledger lifts the drain rather than hiding it.
 *
 * A RELEASE LINE (#2470, {@link isReleaseLine}) IS NOT A CYCLE: the newest line that is one decides, so a stall release lifts nothing.
 */
export function drainInForce(ledger: Pick<SpareCycle, "clean" | "released">[]): boolean {
  const cycles = ledger.filter((line) => !isReleaseLine(line));
  return cycles.length === 0 || cycles[cycles.length - 1].clean === true;
}

/**
 * The engineer roles `sessions.json` MARKS `drain`, in file order. READ, NOT TYPED, for #2279's reason, and a
 * ROLE fact like `spare` (`_rolesNotProcesses`): it names no pane.
 *
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function drainedRoles(path: string | URL = sessionsFile()): string[] {
  const { live } = (
    JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, drain?: boolean }[] });
  return live.filter((s) => s.role === "engineer" && s.drain === true).map((s) => s.name);
}

/**
 * The current run of clean cycles, read from the ledger -- THE FUNCTION #1950's 20 IS READ FROM.
 *
 * `empty` IS SEPARATE FROM `run: 0` because they are different statements: a ledger of one failure says the
 * run was broken, and an EMPTY ledger says nothing has been measured, which must not read as "0 of 20 clean"
 * to anyone deciding whether the condition is close. A failure resets the run; a clean line extends it.
 *
 * ONLY A SINGLE-ROW CLEAN LINE COUNTS (#2407, `ceo`'s ruling on the chairman's point that a cycle spanning three rows is
 * not the cycle the rule means). A line's `rows` is the account, so **a line with no `rows` field is LEGACY and counts
 * for nothing -- never as a reset and never as evidence**, which is what lets the arithmetic not be argued with
 * afterwards: the two lines on the ledger when this landed were 2 of 20, one of them a three-row cycle, and the count
 * restarts at 0. Any other line that has `rows` and is not a clean single-row one (a failure, a multi-row line, the
 * unreadable placeholder {@link readSpareCycles} makes) RESETS the run.
 *
 * A RELEASE LINE (#2470) IS SKIPPED -- neither counted nor a reset: see {@link isReleaseLine}.
 *
 * @param ledger oldest first
 */
export function consecutiveClean(ledger: Pick<SpareCycle, "clean" | "rows" | "released">[]): { run: number; empty: boolean; } {
  let run = 0;
  for (const line of ledger) {
    if (!Array.isArray(line.rows) || isReleaseLine(line)) continue;
    run = line.clean === true && line.rows.length === 1 ? run + 1 : 0;
  }
  return { run, empty: ledger.length === 0 };
}

/**
 * IS THIS LINE A RELEASE THE GATE MADE, NOT A CYCLE THE INSTANCE ENDED (#2470, done-when 5)? DECIDED, NOT DEFAULTED.
 *
 * A stall release used to have exactly two ways to be written, and each was wrong. As `clean: false` it lifts #2324's drain by its own
 * rule -- the drain is in force only while the NEWEST line is clean -- so the standing engineers would resume claiming the moment ONE
 * instance stalled. As `clean: true` it would count toward #1950's run for a cycle that ended with the row unfinished. THE DECISION: a
 * release line is neither. It is written (`clean: false`, because that is what it is, and any reader that knows nothing of it counts
 * it as the failure it is not fooled by) and carries `released`, and {@link consecutiveClean} and {@link drainInForce} both SKIP it --
 * it neither extends nor resets a run, and it neither lifts the drain nor holds it. A stalled instance is not evidence that
 * one-instance-one-row failed; an instance that leaked a second row or left work behind still is, and still writes the line that says so.
 */
export function isReleaseLine(line: Pick<SpareCycle, "released">): boolean {
  return line.released !== undefined;
}

/**
 * The FIRST tracker's row an order is about, or `null` -- for another tracker's row too, deliberately: its number alone names the wrong
 * row (`multi-board-gate.test.ts` pins `other#7` is not row 7). A caller that can act on a keyed row asks {@link rowRefOfOrder}.
 */
export function rowOfOrder(order: { causeKey: string; }): number | null {
  const ref = rowRefOfOrder(order);
  return ref !== null && ref.key === "" ? ref.number : null;
}

/**
 * SPAWN ONLY FOR A ROW THAT WOULD PASS THE CLAIM (`ceo`, #1950 ruling d): the answer to "would the claim refuse
 * this row" for an order about to start a process, so no instance is created to be refused and sit idle.
 *
 * THE CLAIM'S OWN CHECKS, CALLED: #1886's `blockedBy` edge and B4's file overlap, through the same readers
 * `row-claim` uses (`blockedByEdgeReason`, `fileOverlapReason`). B2 is not asked -- a fresh instance holds no
 * rows. `lane:` and `runner:` are not asked either: the gate already routes by lane, and a `lane:ceo` order is
 * not addressed to the pool.
 *
 * EACH REFUSAL NAMES ITS CHECK, because the log line is the only place a row that keeps not spawning can be
 * explained. The row stays OFFERED: a derived cause is not recorded for a refusal, so the next tick asks again
 * and the row spawns once the edge closes or the other pull request merges.
 *
 * A LOOKUP THAT CANNOT ASK OFFERS THE ROW, as the claim does (B2/B4/#1886 all fail open): a guard that stops all
 * spawning when GitHub is down is bypassed and then never consulted. It is SAID. The open-PR list is read once
 * per tick and only when a row has a Region to compare -- it is the expensive read.
 *
 * A CHAIRMAN ROW'S REFUSAL IS WRITTEN ON THE ROW (#4524, `startFresh`): the journal line above is the only place anyone is told, and
 * on 2026-10-09 four ticks of `UNDELIVERED ... #4629 would be refused at the claim by the file-overlap check (B4)` were read by the
 * chairman as the pass serving plain orders first. It is written ONCE per cause ({@link sayOnChairmanRow}), through `post`, which is
 * leak-guarded and is the one write here. When the pull request in the way is IN THE MERGE QUEUE ({@link inMergeQueue}) the claim
 * would refuse today and clear by itself, so the answer is a WAIT that names the PR ({@link MERGE_QUEUE_WAIT_PHRASE}), not a refusal.
 * B4 is not bypassed either way: a wait and a refusal both leave the row unstarted.
 *
 * @returns why the claim would refuse, or `null`
 */
export function spawnClaimability({ run = defaultGh, post = guardedGh, repos,
  warn = (line) => { process.stderr.write(`${line}\n`); } }: { run?: (args: string[]) => string; post?: (args: string[]) => string; warn?: (line: string) => void;
    repos?: readonly { key: string; repo: string; }[]; } = {}): (order: { causeKey: string; startFresh?: boolean; }) => string | null {
  // ONE READ PER TRACKER, because `closes` in each pull request is read against the tracker the ROW lives in (`trackerRepo`): `Closes #7` in
  // a pull request is the first tracker's row 7 and not agent-org's, which is the read B4 makes for a keyed row (#4685).
  const openPrsOf = new Map<string, ReturnType<typeof lookupOpenPrFiles>>();
  const readOpenPrs = (trackerRepo?: string) => {
    const at = trackerRepo ?? "";
    if (!openPrsOf.has(at)) {
      const read = (r: typeof run) => lookupOpenPrFiles({ run: r, log: warn, repos, ...(trackerRepo === undefined ? {} : { trackerRepo }) });
      openPrsOf.set(at, readWithFirstWaveTogether(read, run, run === defaultGh ? runBatch : undefined) as ReturnType<typeof lookupOpenPrFiles>);
    }
    return openPrsOf.get(at) as ReturnType<typeof lookupOpenPrFiles>;
  };
  return (order) => {
    const ref = rowRefOfOrder(order);
    if (ref === null) return `cannot tell which row "${order.causeKey}" is about, so cannot ask the claim's checks`;
    const repo = ref.key === "" ? undefined : trackerRepositoryOf(ref.key);
    if (repo === null) return `cannot tell which tracker "${ref.key}" is in "${order.causeKey}": the project declares no tracker with that key, so cannot ask the claim's checks (#4685)`;
    // A KEYED CHAIRMAN ROW IS NOT WRITTEN ON: `sayOnChairmanRow` and the merge-queue read name the first tracker's issue, and a comment on the
    // wrong repository's row is worse than the journal line it would replace. The refusal is still said, in the journal.
    const chairman = order.startFresh === true && ref.key === "";
    const hold = claimHold(ref, { run, warn, readOpenPrs, chairman, repos, repo });
    if (hold === null) return null;
    if (chairman) sayOnChairmanRow(ref.number, hold, { run, post, warn });
    return hold.reason;
  };
}

/** Why the claim would not take a row now: the line the journal prints, and `key`, which names the CAUSE so a row is told of it once. */
type ClaimHold = { reason: string; key: string; waits: boolean; };

/**
 * The claim's own checks for a row, in the claim's order: #1886's `blockedBy` edge, then B4. `null` when neither would refuse, or could not ask
 * (both fail open, as the claim does). `chairman` is asked for the one read a plain row does not pay: whether the PR in B4's way is in the merge queue.
 */
function claimHold(ref: RowRef, { run, warn, readOpenPrs, chairman, repos, repo }: { run: (args: string[]) => string; warn: (line: string) => void; readOpenPrs: (trackerRepo?: string) => ReturnType<typeof lookupOpenPrFiles>; chairman: boolean; repos?: readonly { key: string; repo: string; }[]; repo?: string; }): ClaimHold | null {
  const row = ref.number;
  const name = rowMention(ref);
  // A KEYED ROW IS READ IN ITS OWN TRACKER, and the refusal says which (#4685): the same number in the first tracker is another row, whose edge and Region are not this one's.
  const where = repo === undefined ? {} : { repo };
  const blocked = blockedByEdgeReason(lookupBlockedByEdge(row, { run, ...where }));
  if (blocked) {
    return { reason: `${name}${repo === undefined ? "" : ` in ${repo}`} would be refused at the claim by the \`blockedBy\` check (#1886): ${blocked}`, waits: false,
      key: `blockedBy:${createHash("sha256").update(blocked).digest("hex").slice(0, 8)}` };
  }
  const mine = lookupMyRegionFiles(row, { run, ...where });
  if (mine === null || mine.length === 0) return null;
  const openPrs = readOpenPrs(repo);
  if (openPrs === null) {
    warn(`wake: could not read the open pull requests -- offering ${name} a spawn anyway (B4 fails open).`);
    return null;
  }
  const overlap = firstOverlap(mine, openPrs, row);
  if (overlap === null) return null;
  const named = prLabel(overlap.pr);
  if (chairman && inMergeQueue(overlap.pr, { run, warn, repos })) {
    return { key: `queue:${named}`, waits: true,
      reason: `${name} waits for ${named}, ${MERGE_QUEUE_WAIT_PHRASE}: B4 (no two open pull requests touch the same file) clears when it merges, and the next tick starts a fresh engineer for it` };
  }
  return { reason: `${name} would be refused at the claim by the file-overlap check (B4): ${overlap.reason}`, key: `B4:${named}`, waits: false };
}

/**
 * The first open pull request B4 would refuse a row for, and why. The rule is asked ONE pull request at a time: every exclusion in it (own PR,
 * held and waiting, not comparable) is per pull request, so the first refusal of a one-element list is the first refusal of the whole one, and the
 * pull request is known -- which is what a wait needs and the rule's own text does not give back as data.
 */
function firstOverlap(mine: string[], openPrs: NonNullable<ReturnType<typeof lookupOpenPrFiles>>, row: number) {
  for (const pr of openPrs) {
    const { reason } = fileOverlapReason(mine, [pr], { rowNumber: row });
    if (reason) return { pr, reason };
  }
  return null;
}

/** `#N`, or `#N in owner/repo` for a pull request of a repository other than the first: the rule's own `prName`. */
function prLabel(pr: { number: number; }): string {
  const { repo } = pr as { repo?: string; };
  return repo === undefined ? `#${pr.number}` : `#${pr.number} in ${repo}`;
}

/**
 * Is this pull request in the merge queue? `gh pr view --json` has no such field, so it is the GraphQL `mergeQueueEntry`, one read for one pull
 * request. A read that fails says so and answers "no": a refusal is the answer that never hides a row, a wait is the one that excuses it.
 */
function inMergeQueue(pr: { number: number; }, { run, warn, repos }: { run: (args: string[]) => string; warn: (line: string) => void; repos?: readonly { key: string; repo: string; }[]; }): boolean {
  const { repo } = pr as { repo?: string; };
  const slug = repo ?? (repos ?? homeProjectDeclaration().code).find((r) => r.key === "")?.repo ?? REPO;
  try {
    return rows().isPullQueued({ repo: slug, number: pr.number, run });
  } catch (err) {
    warn(`wake: could not read whether ${slug}#${pr.number} is in the merge queue (${firstLine(err)}) -- reporting the overlap as a refusal, not a wait.`);
    return false;
  }
}

/**
 * A CHAIRMAN ROW THE CLAIM REFUSES, AFTER THE PRECHECK PASSED, IS WRITTEN ON THE ROW TOO (#4524, third reopening). Measured 2026-10-10 08:16-08:26Z:
 * #4764 carried `priority:chairman` and five ticks said `UNDELIVERED ... no spawn: the claim of #4764 as worker-4764 did not hold (NOT CLAIMED: overlaps the Region of
 * #4738, a row already claimed ...)`. {@link spawnClaimability} reads OPEN PULL REQUESTS, so it passed; the refusal was the claim's own (B4's second half, a row
 * already `in-progress`), made inside the spawn, and no one was told but the journal. It is not the tick's allowance and not the pool: `startFresh` lifted both.
 * Written ONCE per cause by {@link sayOnChairmanRow}; B4 is not bypassed, the row is only no longer silent.
 */
export function sayClaimRefusal({ run = defaultGh, post = guardedGh, warn = (line) => { process.stderr.write(`${line}\n`); } }: {
  run?: (args: string[]) => string; post?: (args: string[]) => string; warn?: (line: string) => void; } = {}): ClaimRefused {
  return (order, refusal) => {
    const ref = rowRefOfOrder(order);
    // A KEYED ROW IS NOT WRITTEN ON, for the reason {@link spawnClaimability} gives: the first tracker's issue of that number is another row.
    if (order.startFresh !== true || ref === null || ref.key !== "") return;
    const key = `claim:${createHash("sha256").update(refusal).digest("hex").slice(0, 8)}`;
    sayOnChairmanRow(ref.number, { reason: refusal, waits: false, key }, { run, post, warn });
  };
}

/**
 * Write a chairman row's claim hold on the row, UNLESS this cause is already there: the marker carries the row and the cause, so a refusal that
 * stands for an hour is one comment, and a NEW cause (the wait ends and the PR is still open) is a second. The row is the state, so the read is the
 * row's comments and nothing is kept in the ledger. A write that fails is SAID and retried by the next tick -- the journal line still stands.
 */
function sayOnChairmanRow(row: number, hold: ClaimHold, { run, post, warn }: { run: (args: string[]) => string; post: (args: string[]) => string; warn: (line: string) => void; }) {
  const marker = `<!-- chairman-row-hold:${row}:${hold.key} -->`;
  const written = attempt(() => {
    if (rowComments(row, marker, run).some((c) => c.marked)) return;
    const headline = hold.waits ? "**Waiting, not refused: this `priority:chairman` row is not started this tick, and will be.**"
      : "**This `priority:chairman` row was NOT started this tick: the claim would refuse it.**";
    rows().commentOnRow({ number: row, body: `${marker}\n${headline} ${hold.reason}\n\nThe gate offers the row again every tick and starts a fresh engineer on the first tick the cause is gone. This is written once for this cause.\n`, run: post });
  });
  if (!written.ok) warn(`wake: could not write #${row}'s claim ${hold.waits ? "wait" : "refusal"} on the row (${firstLine(written.error)}) -- the journal line stands and the next tick tries again.`);
}

/**
 * The reason a claimed tree is NOT ready for its worker, or `null` when it is. A tree with no `package.json` has no toolchain to resolve, so it is not refused.
 * `exists` follows links, so a `node_modules` link that resolves nothing reads as absent, and that is the cause named.
 * `install` is what the claim reported doing to the tree (agent-org#1265), so the reason says why the install did not leave one; `no install ran` when it reported none.
 */
export function worktreeToolchainReason(tree: string, { exists = existsSync, install = "no install ran" }: { exists?: (path: string) => boolean; install?: string } = {}): string | null {
  if (!exists(join(tree, "package.json"))) return null;
  if (exists(join(tree, "node_modules", "typescript", "package.json"))) return null;
  return `\`typescript\` does not resolve from ${join(tree, "node_modules")}: the worktree's node_modules is absent, or a link that resolves nothing; the claim's install: ${install}`;
}

/**
 * A ROW WHOSE WORKTREE IS REFUSED IS WRITTEN ON THE ROW, once per cause, so its owner reads why it was not started instead of finding a silent skip (#1169).
 * A KEYED ROW IS NOT WRITTEN ON, for the reason {@link sayClaimRefusal} gives: {@link rowComments} reads the first tracker's repository.
 */
export function sayToolchainRefusal({ run = defaultGh, post = guardedGh, warn = (line) => { process.stderr.write(`${line}\n`); } }: {
  run?: (args: string[]) => string; post?: (args: string[]) => string; warn?: (line: string) => void; } = {}): ToolchainGate["refused"] {
  return (order, reason) => {
    const ref = rowRefOfOrder(order);
    if (ref === null || ref.key !== "") return;
    const marker = `<!-- worktree-not-ready:${ref.number}:${createHash("sha256").update(reason).digest("hex").slice(0, 8)} -->`;
    const written = attempt(() => {
      if (rowComments(ref.number, marker, run).some((c) => c.marked)) return;
      rows().commentOnRow({ number: ref.number, run: post, body: `${marker}\n**This \`ready\` row was NOT started this tick: its worktree is not ready for a worker.** ${reason}\n\n`
        + "The wake checks the worktree before it starts a worker in it, and offers the row again every tick; a worker starts on the first tick the check passes. "
        + "This is written once for this cause." });
    });
    if (!written.ok) warn(`wake: could not write #${ref.number}'s worktree refusal on the row (${firstLine(written.error)}) -- the journal line stands and the next tick tries again.`);
  };
}

/**
 * The host's directory layout under one root: the linked worktrees AND the primary checkout beside them
 * (`PRIMARY_CHECKOUT` is `HOME_CHECKOUT`). `--worktrees-dir` moves the whole of it, because the claim's
 * `git fetch` runs IN the primary, which a CI runner does not have at the host's path (`spawnSync git ENOENT`).
 */
export function layoutUnder(root: string) {
  return { worktreesDir: root, primary: join(root, basename(PRIMARY_CHECKOUT)) };
}

/**
 * The line of a command's output that says what happened: `row-claim` prints a board-snapshot notice before its
 * verdict, so the FIRST line names the snapshot and not the refusal.
 */
export function verdictLine(output: string) {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
  const found = lines.find((line) => /NOT CLAIMED|REFUSED|COULD NOT|PARTIALLY WRITTEN|fatal:|error:/i.test(line));
  return (found ?? lines[lines.length - 1] ?? "no output").slice(0, REFUSAL_EXCERPT * 2);
}

/**
 * The install outcome the claim reported for its tree (agent-org#1265): the last segment of its STARTED line, which `claimLineFor` writes only when the claim ran
 * an install -- `installed`, `install failed: <first error line>` or `not ready: <what>`. `undefined` when the line names none: an adopted tree, or a tree with no
 * lockfile or with its modules already there. The claim's stdout is the one channel this spawn has to it, because the claim runs as its own process (`ROW_CLAIM`).
 */
export function installOfClaimLine(output: string): string | undefined {
  const started = output.split("\n").find((line) => line.startsWith("STARTED")) ?? "";
  return / \/ (installed|install failed: .+|not ready: .+)$/.exec(started)?.[1];
}

/**
 * agent-org#1217 (follow-up to #1180): A REQUIRED CHECK RED ON A GITHUB 5xx IS RERUN ONCE, here, through the ticket port. Returns the note the order gains, or `null` for today's route:
 * the flag is off (nothing is read, so OFF is byte for byte), the decider says `owner`, or the red could not be read. `rerun` says the jobs were rerun and the order has nothing left to ask;
 * a refused rerun is `owner` with its reason as the note. Never throws: a rerun that cannot be made leaves the order as the gate wrote it.
 */
export function rerunRedOnServerError(red: { repo: string; number: number; head8: string }, failure: CiFailure, { gh, flags, ledgerPath, now }: { gh: Gh; flags: { readonly enabled: boolean }; ledgerPath: string; now: number }): { rerun: boolean; note: string } | null {
  if (!flags.enabled) return null;
  let seat: ReturnType<typeof redRunOfHead>;
  try {
    seat = redRunOfHead(red.repo, red.number, red.head8, gh);
  } catch (err) {
    process.stderr.write(`wake: could not read the run of pull request ${red.number} to rerun it (${firstLine(err)}) -- the order as the gate wrote it.\n`);
    return null;
  }
  if (seat === null) return null;
  const decision = rerunRedOn5xx({ log: failure.errorLines.join("\n"), conclusion: seat.conclusion, rerunsOnThisHead: failure.rerunAlready }, flags);
  if (decision.action !== "rerun") return null;
  try {
    rerunFailedJobsOf(red.repo, seat.runId, gh);
  } catch (err) {
    return { rerun: false, note: `The tick tried to rerun this check's failed jobs, because its last error was a GitHub 5xx, and GitHub refused: ${firstLine(err)}. The failure is yours.` };
  }
  const line = rerunLedgerLine(red.repo, seat.runId, red.head8, decision);
  process.stderr.write(`wake: ${line}\n`);
  try {
    appendFileSync(`${dirname(ledgerPath)}/${CI_RERUN_LEDGER_FILE}`, `${now}\t${line}\n`);
  } catch (err) {
    process.stderr.write(`wake: could not write the rerun ledger line for run ${seat.runId} (${firstLine(err)}); the rerun was requested.\n`);
  }
  return { rerun: true, note: "The tick has rerun this check's failed jobs once itself, because the last error in the log was a GitHub 5xx, not your code. Change nothing; if the check is red again at this head, the failure is yours." };
}

/**
 * The host's clone of the repository a tracker KEY names, or why there is none: `host.json`'s `clones` (#2969, {@link reviewCloneOf}), for a key
 * the project DECLARES. A key it does not declare is a refusal and never the primary's checkout, whose `origin` is the wrong repository's.
 */
export function keyedClone(key: string): { clone: string; } | { refusal: string; } {
  if (trackerRepositoryOf(key) === null) return { refusal: `the project declares no tracker with key \`${key}\`` };
  return reviewCloneOf(key);
}
