// @ts-check
/**
 * A leaf: it imports only `node:*`, the git-env scrubber, `claim-labels.ts` and `herdr-agents.ts`, so `work-gate.ts` (which runs before any `pnpm install`)
 * and `wake.ts` can both import it without one importing the other.
 */
import { resolve } from "node:path";
import { ANSWER_PREFIX, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { idleLimitMs, idleNudgePrompt, stoppedNudgePrompt, declareNudgePrompt, isStoppedHolder, redOwnPrs, redCheckNudgePrompt, unansweredNudgeNote } from "./idle-claimant.ts";
import { herdrAgentName } from "../agents/herdr-agents.ts";
import { ownsPr, type Claim } from "../pulls/pr-ownership.ts";
import { pausedNow } from "../accounts/account-limit.ts";
import { claimRecordOf, type RowComment } from "./claim-record.ts";
import { CLAIM_STALLED, MINUTE_MS, STALL_INTERVAL_MS, prMention, type ClaimFacts, type Reading, withRedChecks } from "../claim-stall/stall-causes-and-claim-readings.ts";
export { killedDeliveries, paneInterrupted, paneThrashed, pathExists, readHerdrRestart, statMtime } from "./pane-and-restart-reads.ts";
export { CLAIMED_WORKER_STALLED, recordStalledNudges, stalledNudgeEvents } from "./stalled-nudge-events.ts";
export { nextStallState, readStallState, writeJsonObject, writeStallState } from "./nudge-memory.ts";


const minutes = (ms: number) => Math.round(ms / MINUTE_MS);

/**
 * `interrupt` (#3535) is a closed row's per-row instance caught mid-turn: the performer stops it, with no prompt
 *
 * `tracker` (agent-org#834) is the declared key of the tracker the row is in, and ABSENT for the home tracker's: `row` is a number in THAT tracker's
 * repository, so the performer reads its labels, posts its comment and declines it there. The tick that read the row fills it (`claim-stall-tick.ts`).
 */
export type ReleaseRequest = { row: number, tracker?: string, session: string, why: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait", branch: string | null, worktree: string | null, idleMinutes: number | null, nudgedAt: number | null, edges?: number[], waiting?: string, mergedPr?: number, mergedPrRepoKey?: string, mergedPrHead?: string, openPrs?: number[], openPrRepoKeys?: (string | undefined)[], answer?: string, interrupt?: boolean, nudges?: number };
export type StallOrder = { session: string, cause: string, subject: string, discriminator: string, prompt: string, causeKey: string, title?: string, release?: ReleaseRequest, resume?: boolean };

/**
 * When the wake ledger last recorded `key` as DELIVERED, or `null`: the line `<epochMs>\t<causeKey>[...]` the tick writes once herdr has accepted the
 * prompt, with a `VOIDED` line (a delivery a restart killed) taking one back. THE LEDGER'S FORMAT IS `wake.ts`'s, which this leaf cannot import, so
 * the test writes a line with the real `ledgerLine` and reads it here: a change of format breaks that test and not the release.
 * @param raw the ledger's text @param {string} key @returns {number | null}
 */
export function nudgeDeliveredAt(raw: string, key: string): number | null {
  const times: number[] = [];
  for (const line of raw.split("\n")) {
    applyLedgerLine(times, line, key);
  }
  return times.length === 0 ? null : Math.max(...times);
}

function applyLedgerLine(times: number[], line: string, key: string): void {
  const fields = line.trim().split("\t");
  const at = Number(fields[0]);
  if (!Number.isFinite(at)) return;
  if (fields[1] === "VOIDED" && fields[2] === key) {
    const index = times.lastIndexOf(Number(fields[3]));
    times.splice(index === -1 ? times.length - 1 : index, 1);
  } else if (fields[1] === key) times.push(at);
}

/**
 * The orders this tick's readings imply: a nudge for a row FIRST found stalled and for one still inside the offer window
 * of its nudge, and a release for a second reading, a blocked claim and a merged one. ONE ORDER PER ROW.
 * An offer is made until its nudge is delivered and never after: the ledger keeps a delivered key for one wake window only, so a later offer would send it again.
 * A release is held while the account is limited.
 *
 * @param readings the readings of this tick, one per open claim
 * @param now the tick's time, epoch ms
 * @param given the optional settings
 * @param given.accountPaused whether the account is limited, so no release is ordered; by default read from the account at `now`
 */
export function claimStalledOrders(readings: { facts: ClaimFacts; reading: Reading; }[] | undefined, now: number, { accountPaused = pausedNow(now) !== null }: { accountPaused?: boolean; } = {}): StallOrder[] {
  const orders: StallOrder[] = [];
  for (const { facts, reading } of readings ?? []) {
    if (reading.kind === "nudge" && reading.idle) orders.push(idleNudgeOrder({ facts, nudgedAt: now, idleMs: reading.idleMs, nudge: reading.count }));
    else if (reading.kind === "nudge") orders.push(nudgeOrder(facts, now, reading.lastMoveAt));
    else if (reading.kind === "nudged" && reading.deliveredAt === null) {
      const floor = idleLimitMs({ built: facts.nothing !== true, prs: withRedChecks(facts.ownPrs), ...(facts.declared === undefined ? {} : { declared: facts.declared }) });
      orders.push(reading.idle ? idleNudgeOrder({ facts, nudgedAt: reading.nudgedAt, idleMs: floor, nudge: reading.count }) : nudgeOrder(facts, reading.nudgedAt, reading.lastMoveAt));
    } else if (reading.kind === "release" && !accountPaused) orders.push(releaseOrder(facts, reading));
  }
  return orders;
}

/** The reading of a release: the `release` member of {@link Reading}, whose `why` says what was released and why. */
type ReleaseReading = Extract<Reading, { kind: "release"; }>;

/**
 * The release, as an order `wake.ts` PERFORMS. It carries every fact the performer needs and the prompt is only what a
 * log line says: a release is not a question, and no session is asked anything.
 * @param facts the row's facts
 * @param reading the release reading, whose `why` says what was released and why
 */
function releaseOrder(facts: Pick<ClaimFacts, "row" | "session" | "branch" | "worktree">, reading: ReleaseReading): StallOrder {
  const release = releaseRequestOf(facts, reading);
  return {
    session: facts.session, cause: "claim-stalled", subject: `row-${facts.row}`, discriminator: `release-${reading.why}`,
    prompt: `RELEASE the claim on #${facts.row} held by ${facts.session}: ${releaseSaidOf(facts, reading, release)}.`,
    causeKey: `${facts.session}/${CLAIM_STALLED}/row-${facts.row}/release-${reading.why}`, release,
  };
}

/**
 * The request the release carries: every fact the performer needs -- the row, the session, why, the branch and the
 * worktree, the idle minutes and the nudge's time -- with the marks the reading adds.
 * @param facts the row's facts the release is of
 * @param reading the release reading
 */
function releaseRequestOf(facts: Pick<ClaimFacts, "row" | "session" | "branch" | "worktree">, reading: ReleaseReading): ReleaseRequest {
  return { row: facts.row, session: facts.session, why: reading.why, branch: facts.branch, worktree: facts.worktree,
    idleMinutes: reading.idleMs === null ? null : minutes(reading.idleMs), nudgedAt: reading.nudgedAt,
    ...(reading.interrupt === true ? { interrupt: true } : {}),
    ...(reading.count === undefined ? {} : { nudges: reading.count }),
    ...(reading.edges === undefined ? {} : { edges: reading.edges }),
    ...(reading.waiting === undefined ? {} : { waiting: reading.waiting }),
    ...mergedPrMemoryOf(reading),
    ...openPrMemoryOf(reading) };
}

/**
 * What a release whose reading names a merged pull request adds to the request: the PR, the answer the row is held for,
 * and its repository and head when the reading named them.
 * @param reading the release reading
 */
function mergedPrMemoryOf(reading: ReleaseReading): { mergedPr: number; answer: string; mergedPrRepoKey?: string; mergedPrHead?: string; } | {} {
  return reading.mergedPr === undefined ? {} : { mergedPr: reading.mergedPr, answer: "product-manager",
    ...(reading.mergedPrRepoKey === undefined ? {} : { mergedPrRepoKey: reading.mergedPrRepoKey }),
    ...(reading.mergedPrHead === undefined ? {} : { mergedPrHead: reading.mergedPrHead }) };
}

/**
 * What a release whose reading lists the holder's open pull requests adds (#3048): the PRs, the answer the row is held
 * for, and their repositories. HELD, NOT POOLED: a gone holder's open PR is the work, so the row goes to `product-manager` and `ready` is not restored.
 * @param reading the release reading
 */
function openPrMemoryOf(reading: ReleaseReading): { openPrs: number[]; answer: string; openPrRepoKeys?: (string | undefined)[]; } | {} {
  return reading.openPrs === undefined || reading.openPrs.length === 0 ? {} : { openPrs: reading.openPrs, answer: "product-manager",
    ...(reading.openPrRepoKeys === undefined ? {} : { openPrRepoKeys: reading.openPrRepoKeys }) };
}

/**
 * What the release's prompt says about the claim being released, per `why`.
 * @param facts the row's facts
 * @param reading the release reading
 * @param release the request the order carries
 */
function releaseSaidOf(facts: Pick<ClaimFacts, "row" | "session">, reading: ReleaseReading, release: ReleaseRequest): string {
  if (reading.why === "stalled") return stalledReleaseSaid(reading, release);
  if (reading.why === "closed") return `#${facts.row} is CLOSED${reading.interrupt === true ? ` while ${facts.session} is mid-turn on it, so the instance is interrupted` : ""}`;
  if (reading.why === "blocked") return `blocked by ${(reading.edges ?? []).map((edge) => `#${edge}`).join(", ")} and the holder holds nothing`;
  if (reading.why === "wait") return `${reading.waiting ?? "a declared wait"}, and the holder holds nothing`;
  if (reading.why === "gone") return `${facts.session} no longer exists in herdr's own listing${release.openPrs === undefined ? "" : `, and ${openPrMentions(release)} is still open (the row is held for product-manager, not returned to the pool)`}`;
  return `${mergedPrMention(release)} merged and the row stayed open`;
}

/**
 * The stalled release's said text: the count of unanswered nudges when the reading has one (agent-org#743), the idle
 * when the holder was idle with no wait field, and the plain nothing-moved otherwise.
 * @param reading the release reading, whose `why` is "stalled"
 * @param release the request the order carries
 */
function stalledReleaseSaid(reading: ReleaseReading, release: ReleaseRequest): string {
  return reading.count === undefined ? (reading.idle ? `idle with no wait field and nothing moved for ${release.idleMinutes} minutes, and the nudge was not answered`
    : `nothing moved for ${release.idleMinutes} minutes and the nudge was not answered`)
    : `${reading.count} nudges went unanswered (idle again after each, and no commit, no pull request and no head moved after any); its open pull request is left as it is`;
}

/**
 * @param release a release whose `why` is "merged" @returns {string}
 * @param release.mergedPr the number
 * @param release.mergedPrRepoKey the string
 */
export function mergedPrMention(release: { mergedPr?: number; mergedPrRepoKey?: string; }): string {
  return prMention(Number(release.mergedPr), release.mergedPrRepoKey);
}

/**
 * @param release @returns {string} its open pull requests, comma-joined, each with its repository
 * @param release.openPrs the list of number
 * @param release.openPrRepoKeys the list of string
 */
export function openPrMentions(release: { openPrs?: number[]; openPrRepoKeys?: (string | undefined)[]; }): string {
  return (release.openPrs ?? []).map((n, i) => prMention(n, release.openPrRepoKeys?.[i])).join(", ");
}

/**
 * The nudge, to the holder: NAMES THE ROW AND THE INTERVAL (Acceptance 1), says what counts as a move so it can be
 * answered in one command, and says what happens if it is not -- including that the work is KEPT.
 *
 * KEYED ON `nudgedAt`, so the key is one per stall episode: it is byte-identical on every tick of the offer window (the
 * ledger drops the repeats) and a row that stalls again later is a new question.
 * A nudge is sent as a plain prompt, never behind a `/clear`: a seat wiped first would be asked what it has built by a context that has forgotten.
 * @param facts the row's facts the nudge is about
 * @param nudgedAt when the nudge was sent, epoch ms
 * @param lastMoveAt the last time the row moved, epoch ms
 */
function nudgeOrder(facts: ClaimFacts, nudgedAt: number, lastMoveAt: number): StallOrder {
  const idle = minutes(nudgedAt - lastMoveAt);
  return {
    session: facts.session, cause: "claim-stalled", subject: `row-${facts.row}`, discriminator: `nudge-${nudgedAt}`,
    prompt: nudgeSignalOf(facts, idle) + nudgeAnswerText(),
    causeKey: nudgeKey(facts.session, facts.row, nudgedAt),
    resume: true,
    ...(facts.title === undefined ? {} : { title: facts.title }),
  };
}

function nudgeSignalOf(facts: ClaimFacts, idle: number): string {
  return `#${facts.row} IS YOURS AND NOTHING ON IT HAS MOVED FOR ${idle} MINUTES (the gate's interval is `
      + `${minutes(STALL_INTERVAL_MS)}): no commit on \`${facts.branch ?? "its branch"}\`, no push, no pull request, no `
      + `changed file in \`${facts.worktree ?? "its worktree"}\`, no row comment from you. THE SIGNAL IS THE ROW, NOT YOU: `
      + "being busy on something else is exactly the case this exists for (#2407, a worktree with 215 uncommitted lines "
      + "and nobody had touched it for seven hours while its holder worked another row).\n";
}

function nudgeAnswerText(): string {
  return "IF YOU ARE WORKING ON IT, SAY SO IN ONE COMMAND: commit what you have, push the branch, or comment on the row. Any "
      + "of the three is a move and resets the clock. IF YOU CANNOT, say what stops you in a FIELD, not a sentence "
      + `(\`${ANSWER_PREFIX}<session>\` for a ruling, \`gh issue edit <n> --add-blocked-by <m>\` for a row you wait on, `
      + "`Not-before:` for a date) -- each clears itself.\n"
      + `IF NOTHING MOVES FOR ${minutes(STALL_INTERVAL_MS)} MINUTES AFTER THIS REACHES YOU the claim is RELEASED (the row is offered to `
      + "the pool again, or comes to `product-manager` if it was not Ready before you took it). Your worktree and everything unpushed in it "
      + "are KEPT, and the next instance starts in them: nothing you have built is lost, and nothing you have not built is held.";
}

/**
 * The nudge's `causeKey`: one per stall episode. The gate derives it here and reads the wake ledger for it, and `wake.ts` records it on delivery,
 * so the key has ONE spelling.
 * @param session the holder's session label
 * @param row the claimed row's number
 * @param nudgedAt the nudge's time, epoch ms
 */
export function nudgeKey(session: string, row: number, nudgedAt: number) {
  return `${session}/${CLAIM_STALLED}/row-${row}/nudge-${nudgedAt}`;
}

/**
 * The nudge to an IDLE holder (#2999): the same cause, key and delivery as {@link nudgeOrder}'s -- so the ledger, the offer window and the
 * second reading's release are ONE mechanism -- with the text that spells the wait fields. A holder re-offered the nudge (not yet delivered)
 * is told the floor, `IDLE_CLAIMANT_MINUTES`, because only the first reading knew how long it had been idle.
 * A holder the stopped clock applies to is told to continue, and the text is chosen from the same facts the reading was.
 * The red-check text names the checks to fix; any other holder with an open pull request is told the count beside the text it always had, whose
 * "nothing is released" sentence the count amends.
 * @param given the nudge's row, times and number
 * @param given.facts the row's facts the nudge is about
 * @param given.nudgedAt when the nudge was sent, epoch ms
 * @param given.idleMs how long the row has been idle, in ms
 * @param given.nudge the nudge's number in this stall, 1 for the first
 */
function idleNudgeOrder({ facts, nudgedAt, idleMs, nudge = 1 }: { facts: ClaimFacts; nudgedAt: number; idleMs: number; nudge?: number; }): StallOrder {
  const isBuilt = facts.nothing !== true;
  const red = isBuilt ? redOwnPrs(withRedChecks(facts.ownPrs)) : [];
  const isCounted = isBuilt && facts.openPrs > 0;
  return {
    session: facts.session, cause: "claim-stalled", subject: `row-${facts.row}`, discriminator: `idle-nudge-${nudgedAt}`,
    prompt: idleNudgePromptOf({ facts, idleMs, nudge, built: isBuilt, red, counted: isCounted }),
    causeKey: nudgeKey(facts.session, facts.row, nudgedAt), resume: true,
    ...(facts.title === undefined ? {} : { title: facts.title }),
  };
}

function idleNudgePromptOf({ facts, idleMs, nudge, built, red, counted }: { facts: ClaimFacts; idleMs: number; nudge: number; built: boolean;
  red: ReturnType<typeof redOwnPrs>; counted: boolean; }): string {
  const what = { row: facts.row, branch: facts.branch, idleMinutes: minutes(idleMs), releaseMinutes: minutes(STALL_INTERVAL_MS), canRelease: facts.openPrs === 0 };
  if (red.length > 0) return redCheckNudgePrompt({ row: facts.row, branch: facts.branch, idleMinutes: what.idleMinutes, red, nudge });
  const text = facts.declared !== undefined && built ? declareNudgePrompt({ ...what, declared: facts.declared })
    : (isStoppedHolder({ built, prs: facts.ownPrs }) ? stoppedNudgePrompt(what) : idleNudgePrompt(what));
  return text + (counted ? `\n${unansweredNudgeNote(nudge)}` : "");
}

/** The memory of the restart notice, beside the nudge's: `{ "<session>/<row>": "<agent session id the holder was last told about>" }`. */
export const AGENT_SESSIONS_FILE = "agent-sessions.json";

/**
 * WHO WAS TOLD THEIR TASKS ARE LOST, from the holder's agent-session id changing. NOT "the session started after its claim": a dispatch CLAIMS FIRST and
 * starts the process after, so every fresh start would read as one (#458's measurement comment). A restart is a second id for a holder the gate has
 * already seen, and `herdr agent list` carries it.
 *
 *   first sighting      remembered, no order: a fresh start (or the first tick after this ships) is not a restart
 *   same id             nothing
 *   a new id            ONE order, offered until the wake ledger shows it DELIVERED and then remembered; a holder mid-turn right after a restart is
 *                       `working`, so a notice dropped on the first tick would never reach it
 *   not listed          unchanged: `goneReading` owns an absent session, and a listing that failed (`null`) is never read as a restart
 *
 * A row already being nudged or released this tick (`nudge`, `nudged`, `release`, `vacating`) is skipped, since that order already tells the holder to
 * continue. A `Claimed-nothing:` claim is never told (as the stopped clock is not its own). `after` carries only the rows still claimed, so it cannot grow.
 * @param given the readings and the memory this tick reads
 * @param given.readings the claim readings of this tick
 * @param given.sessions herdr's agent session ids by agent name, or `null` when the listing failed
 * @param given.acked the agent session id each slot was last told about
 * @param given.delivered whether the wake ledger shows a key as delivered
 */
export function restartNotices({ readings, sessions, acked, delivered }: {
        readings: { facts: ClaimFacts; reading: Reading; }[]; sessions: Map<string, string> | null; acked: Record<string, string>; delivered: (key: string) => boolean;
    }): { orders: StallOrder[]; after: Record<string, string>; } {
  const orders: StallOrder[] = [];
  const after: Record<string, string> = {};
  for (const { facts, reading } of readings) {
    const step = restartStep({ facts, reading, sessions, acked, delivered, orders });
    if (step.kept !== undefined) after[step.slot] = step.kept;
  }
  return { orders, after };
}

type RestartStep = { facts: ClaimFacts; reading: Reading; sessions: Map<string, string> | null; acked: Record<string, string>;
  delivered: (key: string) => boolean; orders: StallOrder[]; };

const RESTART_SKIPPED_KINDS: Set<Reading["kind"]> = new Set(["nudge", "nudged", "release", "vacating"]);

function restartStep({ facts, reading, sessions, acked, delivered, orders }: RestartStep): { slot: string; kept: string | undefined; } {
  const slot = `${facts.session}/${facts.row}`;
  const remembered = typeof acked[slot] === "string" ? acked[slot] : undefined;
  const current = sessions?.get(herdrAgentName(facts.session));
  if (current === undefined || facts.nothing === true || remembered === current) return { slot, kept: remembered };
  if (remembered === undefined || delivered(restartNoticeKey(facts.session, facts.row, current))) return { slot, kept: current };
  if (!RESTART_SKIPPED_KINDS.has(reading.kind)) orders.push(restartNoticeOrder(facts, current));
  return { slot, kept: remembered };
}

/**
 * `<session>/claim-stalled/row-<n>/restart-<id>`: one per restart of one holder's session, spelled like {@link nudgeKey} so the ledger reads it the same way.
 * @param session the holder's session label
 * @param row the claimed row's number
 * @param agentSession the holder's agent session id after the restart
 */
export function restartNoticeKey(session: string, row: number, agentSession: string) {
  return `${session}/${CLAIM_STALLED}/row-${row}/restart-${agentSession}`;
}

/**
 * THE ORDER TO A HOLDER WHOSE SESSION RESTARTED: its background tasks went with the old process, so the completion notice it is waiting for will never
 * come. The `claim-stalled` cause, like every "go back to your work" order here, so it is delivered and counted by the machinery that already is.
 * @param facts the row's facts the notice is about
 * @param agentSession the agent session id after the restart
 */
function restartNoticeOrder(facts: ClaimFacts, agentSession: string): StallOrder {
  return {
    session: facts.session, cause: "claim-stalled", subject: `row-${facts.row}`, discriminator: `restart-${agentSession}`,
    prompt: `#${facts.row} IS YOURS AND YOUR SESSION RESTARTED: every background task you started before the restart is LOST, and no completion notice `
      + "will ever arrive for it.\n"
      + `RE-READ the row, its pull request and its checks, then CONTINUE from where \`${facts.branch ?? "its branch"}\` stands: re-run what was running, push `
      + "what is unpushed. This is sent once for this restart.",
    causeKey: restartNoticeKey(facts.session, facts.row, agentSession), resume: true,
    ...(facts.title === undefined ? {} : { title: facts.title }),
  };
}


/** a pull request GitHub says closed the row: ANY of them, in any tracked repository */
export type ClosingPr = { number: number, headRefName?: string, title?: string };
/**
 * a CLOSED row that still carries the claim label, as `gh issue list --state closed --label in-progress` returns it
 */
export type ClosedClaimedRow = { number: number, title?: string, labels?: ({ name?: string } | string)[], comments?: RowComment[], closedByPullRequestsReferences?: ClosingPr[] };

/**
 * THE ORDERS FOR CLAIMS THAT OUTLIVED THEIR ROW: a row CLOSED (not planned, or superseded by hand) while it still carries `in-progress` and a
 * `session:` label. Measured on #3530: closed 51 seconds after the claim, labels taken off by hand 14 min 8 s later, the instance still building.
 *
 * NOTHING ELSE CAN SEE ONE. `claimStallTick` evaluates the OPEN claimed rows, a closed row is in none of them, and `spareDecision` ends an
 * instance only BETWEEN turns, which is right for a row that is open (forcing a delivery wipes the work it interrupts, #1966) and wrong for one that no longer exists.
 *
 * A ROW CLOSED BY ITS OWN PULL REQUEST IS RELEASED HERE TOO (#1463). One of `closedByPullRequestsReferences` may be the CLAIMANT'S (`ownsPr`: the claimed branch,
 * the row suffix or the title's reference, the same rungs the merged release uses). That used to be left to "the merge's settle", and that settle does not exist
 * for an atomaut row: the close-rows sweep lives in the host repository's CI and was never copied here, and the merged release reads OPEN rows only. #1325's labels
 * (closed by #1378, its own pull request) were kept for 39 hours by that exemption, and the stall detector said so every tick. So the claim is released like any
 * other closed one, and the line that says why is said ONCE per stand (`once`: the memory of the last tick's own-pull-request lines), never on every tick.
 * A closing reference that is NOT the claimant's -- somebody else's pull request, in this repository or the other -- is this release's case as before (review of #313).
 *
 * THE INTERRUPT IS DECIDED HERE, FROM THE READING OF HERDR: the holder is a per-row instance (`isInstance`) AND `working`. A standing seat is
 * released and never interrupted, and an idle instance has nothing to interrupt. `agents === null` (herdr could not be asked) is NOT "idle": the release
 * still happens, because the row's state is what decides it, and it is said that the instance's state was unread.
 *
 * `rows === null` is a refused read -- reported as UNREAD, never as "no closed claim" and never as one found.
 * @param args
 * `said` is the own-pull-request memory: what the last tick said (keyed `tracker#row`, valued by the stand: the session and the pull request). A line is said
 * only when its key's stand is new to `said`; without `said` it is said every time. The result's `stands` is what this tick says, which the caller writes back.
 * @param args.rows the list of ClosedClaimedRow or literal
 * @param args.agents the list of object with `label`, `status` or literal
 * @param args.repo the string
 * @param args.isInstance THE INTERRUPT IS DECIDED HERE, FROM THE READING OF HERDR: the holder is a per-row instance (`isInstance`) AND `working`.
 * @param args.log the function
 * @param args.trackerRepo the string
 * @param args.said `said` is the own-pull-request memory: what the last tick said (keyed `tracker#row`, valued by the stand: the session and the pull request).
 * @returns
 */
export function closedClaimOrders({ rows, agents, repo, isInstance, log = () => {}, trackerRepo, said }: {
        rows: ClosedClaimedRow[] | null; agents: { label: string; status: string; }[] | null; repo: string;
        isInstance: (session: string) => boolean; log?: (line: string) => void; trackerRepo?: string;
        said?: Record<string, string>;
    }): ClosedClaims {
  if (rows === null) {
    log(`claim-stall: the closed rows still carrying a claim were NOT read this tick${agents === null ? " (herdr could not be asked, so whether a per-row instance exists is unknown)" : ""} -- a closed row's claim was NOT evaluated.\n`);
    return { orders: [], stands: {} };
  }
  return closedClaimsIn(rows, { agents, repo, isInstance, log, trackerRepo, said });
}

function closedClaimsIn(rows: ClosedClaimedRow[], dependencies: ClosedRowDependencies): ClosedClaims {
  const claims: ClosedClaims = { orders: [], stands: {} };
  for (const row of rows) addClosedRow(claims, row, dependencies);
  return claims;
}

type ClosedRowDependencies = Parameters<typeof closedClaimOrder>[1];

function addClosedRow(claims: ClosedClaims, row: ClosedClaimedRow, dependencies: ClosedRowDependencies): void {
  const { order, ownClose } = closedClaimOrder(row, dependencies);
  if (order !== null) claims.orders.push(order);
  if (ownClose !== null) Object.assign(claims.stands, { [ownClose.key]: ownClose.stand });
}

/** The closed rows' release orders, and the own-pull-request stands this tick said (`tracker#row` -> `session#pull request`). */
export type ClosedClaims = { orders: StallOrder[]; stands: Record<string, string> };

/**
 * ONE closed row's release order, or `null` with the reason said on `log`, and `ownClose`: the row's key and the own-pull-request stand it said, or `null` when no pull request of the claimant closed it.
 * @param row the closed row
 * @param given the seams of this closed row
 * @param given.agents herdr's agents and their states, or `null` when herdr could not be asked
 * @param given.repo the host repository's root, which a worktree path is resolved against
 * @param given.isInstance whether a session is a per-row instance
 * @param given.log says why a row was not released
 * @param given.trackerRepo the tracker's repository key, when it is not the home tracker
 * @param given.said the own-pull-request memory of the last tick
 */
function closedClaimOrder(row: ClosedClaimedRow, { agents, repo, isInstance, log, trackerRepo, said }: { agents: { label: string; status: string; }[] | null; repo: string; isInstance: (session: string) => boolean; log: (line: string) => void; trackerRepo?: string; said?: Record<string, string>; }): { order: StallOrder | null; ownClose: { key: string; stand: string } | null } {
  const session = sessionLabelOf(row, log);
  if (session === null) return { order: null, ownClose: null };
  const record = claimRecordOf(row.comments ?? []);
  const branch = record?.branch ?? null;
  const claimant = { row: row.number, branch, session, ...(trackerRepo === undefined ? {} : { trackerRepo }) };
  const { own, ownClose } = ownCloseOf(row, session, claimant);
  if (own !== undefined && ownClose !== null && said?.[ownClose.key] !== ownClose.stand) log(`claim-stall: #${row.number} was closed by its own pull request (#${own.number}) -- no merge settle clears an atomaut row's claim labels, so ${session}'s claim is released here.\n`);
  const order = closedReleaseOrder({ row, session, branch, worktree: record?.worktree ?? null, agents, repo, isInstance, log });
  return { order, ownClose };
}

/**
 * The session a closed row's labels carry, or `null` when they carry not exactly one: the row's claim is released only
 * when exactly one session holds it, and the reason is said on `log` when they do not.
 * @param row the closed row
 * @param log where the not-exactly-one reason is said
 */
function sessionLabelOf(row: ClosedClaimedRow, log: (line: string) => void): string | null {
  const names = (row.labels ?? []).map((label) => (typeof label === "string" ? label : String(label.name ?? "")));
  const sessions = names.filter((name) => name.startsWith(SESSION_PREFIX));
  if (sessions.length !== 1) {
    log(`claim-stall: closed #${row.number} carries ${sessions.length} session labels -- its claim was not released.\n`);
    return null;
  }
  return sessions[0].slice(SESSION_PREFIX.length);
}

/**
 * The own pull request that closed the row, and the stand the claim says: `tracker#row` -> `session#PR` when the
 * claimant's own PR closed it, and `null` when no pull request of the claimant closed it.
 * @param row the closed row
 * @param session the row's session
 * @param claimant the claim the row's label and comment carry
 */
function ownCloseOf(row: ClosedClaimedRow, session: string, claimant: Claim): { own: ClosingPr | undefined; ownClose: { key: string; stand: string } | null } {
  const own = (row.closedByPullRequestsReferences ?? []).find((pr) => ownsPr(claimant, pr) !== null);
  const ownClose = own === undefined ? null : { key: `${claimant.trackerRepo ?? ""}#${row.number}`, stand: `${session}#${own.number}` };
  return { own, ownClose };
}

/** The closed row's release's seams: the row, its session, branch and worktree, herdr's state of the session, the repository, the instance test, and where the not-read reason is said. */
type ClosedReleaseDependencies = {
  row: ClosedClaimedRow; session: string; branch: string | null; worktree: string | null;
  agents: { label: string; status: string; }[] | null; repo: string; isInstance: (session: string) => boolean; log: (line: string) => void;
};

/**
 * The closed row's release order: the row released as `closed`, with the interrupt (#3535) when the row's per-row
 * instance is caught mid-turn and herdr's state of it was read.
 * @param deps the closed row's seams
 */
function closedReleaseOrder(deps: ClosedReleaseDependencies): StallOrder {
  const holder = deps.agents?.find((agent) => agent.label === deps.session);
  if (deps.agents === null) deps.log(`claim-stall: closed #${deps.row.number}: herdr's state of ${deps.session} was not read, so no interrupt is ordered.\n`);
  return releaseOrder({ row: deps.row.number, session: deps.session, branch: deps.branch,
    worktree: deps.worktree === null ? null : resolve(deps.repo, deps.worktree) },
  { kind: "release", why: "closed", lastMoveAt: null, idleMs: null, nudgedAt: null,
    ...(deps.isInstance(deps.session) && holder?.status === "working" ? { interrupt: true } : {}) });
}
