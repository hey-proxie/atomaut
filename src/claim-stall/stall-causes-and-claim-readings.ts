import { spawnSync } from "node:child_process";
import { sandboxGitEnv } from "../lib/git-env.ts";
import type { LabelEvent } from "../claim-provenance.ts";
import { PluginActivationRefusal } from "../plugins/code-host-slot.ts";
import { rows } from "../plugins/rows.ts";
import { cloneOfKey, type CloneAnswer } from "../clone-of-key.ts";
import type { GitRun } from "./stall-causes-and-claim-readings-m1.ts";
import { gitInvocation } from "./stall-causes-and-claim-readings-m2.ts";
export { CLAIM_STALLED, CONTINUATION_CAUSES, DONE_FOOTER, GONE_CONFIRM_MS, INTERRUPTED_SETTLE_MS, MAX_CONTINUATIONS, RESTART_RESEND_WINDOW_MS, STALL_STATE_FILE, STALL_UNTOLD_RELEASE_MS, WAIT_RELEASE_KINDS, claimReading, gitInvocation, readClaim, readJsonObject, withRedChecks } from "./stall-causes-and-claim-readings-m2.ts";
export type { Reading } from "./stall-causes-and-claim-readings-m2.ts";
export { INTERRUPTED_TEXT, MINUTE_MS, STALL_INTERVAL_MS, THRASH_TEXT, Unreadable, claimFactsFrom, commentMove, fileMove, holderWorkAtRisk, newestOwnCommit, once, prMention, sessionLabelAddedAt, unmetWaitingFor, workAtRisk, workAtRiskInPrRepo } from "./stall-causes-and-claim-readings-m1.ts";
export type { ClaimFacts, ClaimInput, ElsewherePrs, GitRun, HostReads, MergedPr, OpenPr } from "./stall-causes-and-claim-readings-m1.ts";

export { cloneOfKey, type CloneAnswer };

export const KEPT_CLAIMS_FILE = "kept-claims.json";
export const RESTART_STATE_FILE = "restart-resends.json";

// --- GIT AND THE FILESYSTEM, THROUGH SEAMS

/**
 * `git -C <dir> ...`, never throwing: a timeout or a spawn failure is `status: null`, which every reader above turns into
 * `Unreadable` rather than into "no commits".
 * @type {GitRun}
 */
export const gitRun: GitRun = (dir, args) => {
  const ran = spawnSync("git", gitInvocation(dir, args), { encoding: "utf8", env: sandboxGitEnv(), timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER });
  return { status: ran.status, out: ran.stdout ?? "" };
};

const GIT_TIMEOUT_MS = 20_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

// --- THE PULL REQUEST'S OWN REPOSITORY (#3453)

// --- THE READING

// --- THE FACTS OF ONE ROW

/** The bound on the one `gh` call that reads a row's label events: a call that hits it is a read that failed, which {@link readLabelEvents} turns into `null` and never into "no events". */
const LABEL_EVENTS_TIMEOUT_MS = 20_000;

/**
 * A row's label events, or `null` for any read that did not answer in full. One REST call, made only for a claim with a merged pull
 * request of its own after the record, so a quiet org spends none (and the REST core pool, not GraphQL's). The code host asks (`labelEventsOf`); this
 * keeps the bound on the call and the rule that a read which will not answer is `null`.
 * @param row @param {string} repo `owner/repo` of the tracker, whose issue numbers the row is @param {(args: string[]) => string} [run] the caller's own executor, which throws when `gh` refuses
 * @returns
 */
export function readLabelEvents(row: number, repo: string, run?: (args: string[]) => string): LabelEvent[] | null {
  try {
    return rows().labelEventsOf({ repo, row, run: run ?? ((args) => rows().gateRun({ timeoutMs: LABEL_EVENTS_TIMEOUT_MS, capture: true })(args)) });
  } catch (error) {
    if (error instanceof PluginActivationRefusal) throw error; // a code host that serves no rows is refused by name, and is not a read that failed
    return null;
  }
}

// --- THE NUDGE MEMORY

/**
 * keyed by row number, one memory or the other per row: a nudge (`idle` when it was the idle-claimant's, #2999), the tick a session was first found gone, or the tick a holder was first found idle.
 */
export type StallState = Record<string, { session: string, nudgedAt?: number, goneSince?: number, idleSince?: number, idle?: boolean, nudges?: number }>;

