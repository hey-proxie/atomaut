/**
 * Split out of `src/work-gate/claim-stall-tick.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: ClaimMoves, LIVE_HOST_READS, TrackerClaims, agentSessionsFor, agentsFor, canaryHourOf, canaryWatching, declaredWait, declaredWaitOf, ledgerText, otherTrackerClaims, readAckedSessions, restartFor, rowsPerSession, trackerUnits, verifiedCloseOf, verifiedCloseOrderOf, waitingForOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { labelsOf } from "./vocabulary.ts";
import { systemctlRun } from "./reads.ts";
import { CLAIM_LABEL } from "../claim-labels.ts";
import {
  gitRun, readLabelEvents, Unreadable, withRedChecks,
} from "../claim-stall/stall-causes-and-claim-readings.ts";
import { pathExists, statMtime, readHerdrRestart } from "../claim-stall.ts";
import { claimRecordOf } from "../claim-record.ts";
import {
  idleClaimantReading, verifiedCloseOrder, type VerifiedCloseOrder,
} from "../idle-claimant.ts";
import { readAgents, readAgentSessions } from "../herdr-agents.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL, SESSION_PREFIX } from "../project-vocabulary.ts";
import { waitingOn, fleetWaitingOn, describeWaiting } from "../waiting-condition.ts";
import { declaredWaitsOf, waitItemOf, conditionHolds, type WaitFacts } from "../wait-condition.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { DEFAULT_CANARY_OPTIONS } from "../org-health.ts";
import {
  machineryFlagOn, parseCanaryState, type CanaryState,
} from "../org-health/fleet-build-readings.ts";
import { existsSync, readFileSync } from "node:fs";

/**
 * What the live tick reads the host with. `labelEvents` (#4789) is the tracker's row history, so a merge counts only from when THIS session's label
 * was added; without it a hand-started engineer inherits the previous holder's merged pull request. #612 reads the same history for the stall clock,
 * so without it a hand-started engineer is nudged at its first tick.
 */
export const LIVE_HOST_READS: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads = { git: gitRun, exists: pathExists, mtime: statMtime,
  labelEvents: (row: number) => readLabelEvents(row, homeProjectDeclaration().tracker[0].repo) };

/**
 * What a claim's holder has DONE, as plain data: the times
 * of the claim and of the holder's newest comment, commit and push, the pull requests that are the claim's own (`ownsPr`, in every tracked repository) and the
 * merge of one since the claim. Data and not `ClaimFacts`, whose `file` and `work` are thunks that a Map in `decide`'s arguments could not carry through the shadow tap
 */
export type ClaimMoves = { claimedAt: number, comment: number | null, commit: number | null, push: number | null,
  openPrs: { createdAt?: string, labels?: ({ name?: string } | string)[], number?: number, repoKey?: string, reviewDecision?: string | null,
  checksPending?: boolean }[], mergedAt: number | null };

/**
 * (agent-org#747) ONE OTHER DECLARED TRACKER'S CLAIMED ROWS, as the stall pass reads them. `key` is the tracker's declared key (`agent-org`), which every memory
 * entry and order subject of its rows is namespaced by, and `repo` is its `owner/repo`, which a pull request title's reference and the row's label history name.
 * `rows: null` is a tracker whose open rows could not be read, and `claimedComments: null` one whose claimed rows' comments could not: each is SAID as unread
 * and never read as "no claim" (a tracker read as empty would forget every nudge it had sent).
 */
export type TrackerClaims = { key: string; repo: string; rows: any[] | null; claimedComments: any[] | null };

/** Every OTHER declared tracker's claimed rows, asked for by calling `trackers` here and not in `work-gate.ts`, so that what a tick reads is what it evaluates; empty when none are declared. A thrown read is a tracker said as unread (`rows: null`) by `claimStallTick`, and never an empty list. */
export function otherTrackerClaims(trackers: (() => TrackerClaims[]) | undefined): TrackerClaims[] {
  return trackers === undefined ? [] : trackers();
}

/** The wake ledger's text, `""` when it cannot be read. */
export function ledgerText(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * (agent-org#1536) THE ORDER a {@link VerifiedCloseOrder} becomes: a prompt to `product-manager` (the reader that closes rows the claimant read as done), naming the
 * note and how long it has stood, so the close is checkable by whoever reads it. `discriminator` is the note, so a new note is a new order and the same one is not repeated.
 */
export function verifiedCloseOrderOf(close: VerifiedCloseOrder, { session, subject, now }: { session: string; subject: string; now: number; }): import("../claim-stall.ts").StallOrder {
  const minutes = Math.floor((now - close.verifiedAt) / 60_000);
  return { session: close.to, cause: "verified-close", subject, discriminator: close.note, causeKey: `verified-close:${close.row}`,
    prompt: `${subject} IS CLAIMED BY ${session}, WHICH WROTE "VERIFIED" (OR ITS DONE-WHEN ITEMS AS MET) ON IT ${minutes} MINUTES AGO AT ${close.note}, AND HAS BEEN IDLE SINCE. `
      + `THE ROW IS YOURS TO CLOSE: read each Done-when item against that note and the comments it names. If every item is met, close the row (\`gh issue close\`) with a comment that names `
      + "each item and the comment holding its reading. If one is not met, say which, and do not close it." };
}

/**
 * (agent-org#1536) THE GATE'S READING OF ONE CLAIMED ROW for the verified close: `verifiedCloseOrder`'s, fed the holder's idle run the way the claim-stall reading
 * has it -- `idleClaimantReading` on the same facts and herdr's listing. `idleSince` is the row's last move, as `org-health.ts` gives it, so an idle holder's run
 * is at least that long. A holder that is busy, waiting on a declared field, or whose listing could not be read is not idle, and its row is not ordered closed.
 */
export function verifiedCloseOf({ row, labels, session, facts, comments, agents, now }: { row: number; labels: string[]; session: string; facts: import("../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts;
  comments: any[]; agents: { label: string; status: string; }[] | null; now: number; }): VerifiedCloseOrder | null {
  // a commit or push git will not answer for is not a move that can be dated, so the row is not ordered closed this tick (as `movesOfTick` skips it)
  let lastMove: number;
  try {
    lastMove = Math.max(facts.claimedAt, facts.comment ?? 0, facts.commit() ?? 0, facts.push() ?? 0);
  } catch (err) {
    if (err instanceof Unreadable) return null;
    throw err;
  }
  const idle = idleClaimantReading({ session, prs: withRedChecks(facts.ownPrs), built: facts.nothing !== true, waitKinds: facts.waitKind ? [facts.waitKind] : [] },
    { now, agents, idleSince: lastMove });
  if (idle.kind !== "watching" && idle.kind !== "stall") return null;
  return verifiedCloseOrder({ row, labels, claimant: session, claim: claimRecordOf(comments), comments, idleSince: idle.since }, { now });
}

/**
 * What a row DECLARES it is waiting on, as a phrase, or `null`. Only the waits that are DATA the org already reads -- a
 * future `Not-before:`, an `answer:<session>` label, a `Fleet-hold-until:` and the chairman's label -- and NOT an open
 * `blockedBy` edge, which `claimReading` treats separately (a holder with nothing built is released from one).
 *
 * `answer:<the holder>` IS NOT A WAIT OF THE HOLDER'S. It says a session owes an answer, and when that session is the one holding the row it
 * is the row waiting on the HOLDER -- the opposite of a holder with a legitimate reason to be quiet. `ceo`'s ruling on the 2026-09-25 stalled
 * sweep (a comment on #2470, section B) has `product-manager` set `answer:<holder>` on each stalled claim to wake it; reading those as
 * declared waits would exempt exactly the rows this cause exists for. An `answer:` owed by ANOTHER session (`answer:product-manager` on a
 * row an orchestrator holds) is the holder waiting on a ruling, and is respected.
 */
export function declaredWait(row: any, holder: string, waitFacts: WaitFacts | null, watching: ReadonlySet<string> | null): string | null {
  return declaredWaitOf(row, holder, waitFacts, watching)?.phrase ?? null;
}

/**
 * `declaredWait`'s decision with its KIND, which is the `WAIT_FIELDS` key `idle-claimant.ts` counts as a field (#2999): ONE decider for "this
 * row has a wait field", so the idle reading and the clock reading cannot disagree about a row. `blocked` (the label) is not a kind: it names
 * no referent. `fleet-hold` is a `Fleet-hold-until:` line, whose second meaning -- a claim on the workers -- nothing else reads.
 *
 * `canary-hour` is a row that names a machinery flag the canary is still watching (`canaryHourOf`), read after the row's own declared waits so a row that
 * states one keeps its kind.
 */
export function declaredWaitOf(row: any, holder: string, waitFacts: WaitFacts | null, watching: ReadonlySet<string> | null): { kind: string; phrase: string; } | null {
  if (labelsOf(row).includes(CHAIRMAN_LABEL)) return { kind: "chairman", phrase: `waiting on the chairman (${CHAIRMAN_LABEL})` };
  const waiting = waitingOn({ ...row, blockedBy: { nodes: [] } }) ?? fleetWaitingOn(row);
  if (waiting !== null && !(waiting.kind === "answer" && waiting.session === holder)) {
    const kind = waiting.kind === "date" ? "not-before" : waiting.kind === "row" ? "blocked-by" : waiting.kind;
    return { kind, phrase: describeWaiting(waiting) };
  }
  return canaryHourOf(row, watching) ?? waitingForOf(row, waitFacts);
}

/**
 * A `Waiting-for:` line in the row's body whose condition is NOT yet true (#1183). The body's own line is read here because `waitingOn` reads only
 * the fields above, so a holder that declared its wait in the body was nudged as though it had declared none. The line is read against the SAME facts
 * the work gate reads for ready rows (`waitFacts`), and a condition that is unknown (`null`: an unread reference, `manual`, an unreadable line) is NOT a
 * declared wait -- a failed read never excuses a quiet holder. A met condition returns `null` on the same tick, so the holder is nudged again.
 *
 * `kind` stays out of `WAIT_RELEASE_KINDS`: a holder with work is not released by it, and one with no work is kept `waiting`, as every unknown kind is.
 */
function waitingForOf(row: any, waitFacts: WaitFacts | null): { kind: string; phrase: string; } | null {
  if (waitFacts === null) return null;
  const unmet = declaredWaitsOf(waitItemOf(row, "row")).waits.find((wait) => conditionHolds(wait, waitFacts) === false);
  return unmet === undefined ? null : { kind: "waiting-for", phrase: `Waiting-for: ${unmet.text}` };
}

/**
 * The `canary-hour` decision: a row whose title or body NAMES a flag the canary is still watching, read as `namesOwedKey` reads a name in
 * `flag-switch-ledger.ts` -- a whole word, not a prefix or a dotted part of a longer name.
 */
function canaryHourOf(row: any, watching: ReadonlySet<string> | null): { kind: string; phrase: string; } | null {
  if (watching === null) return null;
  const text = `${row.title}\n${row.body ?? ""}`;
  const flag = [...watching].find((name) => new RegExp(`(^|[^\\w.])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.])`).test(text));
  return flag === undefined ? null : { kind: "canary-hour", phrase: `waiting on the machinery canary for \`${flag}\`, which is still inside its hour` };
}

/**
 * How many claimed rows each session holds: a pull request's `session:` label names a session, which is a claim's own only for a session holding one (#3445).
 */
export function rowsPerSession(held: any[]): Map<string, number> {
  const counts = new Map();
  for (const row of held) {
    for (const label of labelsOf(row).filter((n: string) => n.startsWith(SESSION_PREFIX))) {
      const session = label.slice(SESSION_PREFIX.length);
      counts.set(session, (counts.get(session) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The herdr workspace listing `goneReading` needs (#2747): the caller's reading when it has one, else a live `herdr
 * workspace list` -- and only when some row is claimed, so a quiet org makes no herdr call either. Mirrors `restartFor`
 * exactly, for the same testability reason this file's own header states about "who is free": a live default is a seam,
 * never the only path, so the gate stays runnable from CI on a fixture alone.
 */
export function agentsFor(held: any[], given: { label: string; status: string; }[] | null | undefined): { label: string; status: string; }[] | null {
  if (given !== undefined) return given;
  return held.length > 0 ? readAgents() : null;
}

/**
 * The restart the no-progress clock may not precede: the caller's reading when it has one, else `systemctl`'s -- and only when
 * some row is claimed, so a quiet org spawns nothing.
 */
export function restartFor(held: any[], given: number | null | undefined): number | null {
  if (given !== undefined) return given;
  return held.length > 0 ? readHerdrRestart(systemctlRun) : null;
}

/** What each holder's session was last told about, `{}` when the file is missing or unreadable: an unreadable memory only ever MISSES a notice, never repeats one. */
export function readAckedSessions(path: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * The herdr agent listing's session ids the restart notice reads (#458): the caller's reading when it has one, else a live one -- unless the caller
 * supplied the workspace listing (`agents`) and not this, which is a fixture, and makes no herdr call. Only when some row is claimed.
 */
export function agentSessionsFor(held: any[], given: Map<string, string> | null | undefined, agents: unknown): Map<string, string> | null {
  if (given !== undefined) return given;
  return held.length > 0 && agents === undefined ? readAgentSessions() : null;
}

/**
 * The machinery flags the canary is still WATCHING at `now`: switched ON, with no final verdict (`passed` or `reverted`), and inside the hour its `onAt`
 * starts (a flag the gate has not yet started has no `onAt`, and its hour has not begun, so it is watching). Read from the canary file in `stateDir`, the
 * file the gate writes. The names are the file's own keys: `switchFlag` writes only a name in `FLAG_REGISTRY`, so these are the registered flags, and
 * the registry is not imported here because `machinery-flag.ts` imports this family's work-gate modules, and importing it from here throws at load (a TDZ error).
 * `null` when that file cannot be read or is not its shape: a failed read never excuses a quiet holder.
 */
export function canaryWatching(stateDir: string, now: number): ReadonlySet<string> | null {
  const path = `${stateDir}/${CANARY_STATE_FILE}`;
  let state: CanaryState;
  try {
    state = parseCanaryState(existsSync(path) ? readFileSync(path, "utf8") : null);
  } catch {
    return null;
  }
  const windowMs = DEFAULT_CANARY_OPTIONS.windowMinutes * 60_000;
  return new Set(Object.keys(state.flags).filter((name) => {
    const record = state.flags[name];
    return machineryFlagOn(state, name) && record.verdict !== "passed" && record.verdict !== "reverted" && (record.onAt === null || now < record.onAt + windowMs);
  }));
}

/** Each tracker with its claimed rows, or the reason its rows were not read; an unread tracker is said here, once per tick. */
export function trackerUnits(trackers: TrackerClaims[], log: (line: string) => void) {
  return trackers.map((tracker) => {
    const heldRows = tracker.rows === null ? [] : tracker.rows.filter((r) => labelsOf(r).includes(CLAIM_LABEL));
    const unread = tracker.rows === null ? "its open rows could not be read"
      : heldRows.length > 0 && tracker.claimedComments === null ? "the comments on its claimed rows could not be read" : null;
    if (unread !== null) log(`claim-stall: tracker \`${tracker.key}\` (${tracker.repo}): ${unread} -- its claimed rows were NOT evaluated this tick (UNREAD, which is not "no claim"; its nudge memory is kept).\n`);
    return { tracker, held: heldRows, unread };
  });
}
