/**
 * The completion heartbeat: the last tick's epoch milliseconds, written to the tracker's Actions variable and to one standing comment, for readers off this host.
 */
import { editComment } from "../ticket-port/approved-unqueued-reads.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { rows } from "../plugins/rows.ts";
import { ghRun } from "./code-host-runner.ts";
import { whatGhSaid } from "./tick-error-text.ts";
import type { HeartbeatWrite, TrackerReader, TrackerRepository } from "./completion-heartbeat.types.ts";

/** The one GitHub object the last completion lives in (a11ign/a11ign#3880): a variable of EACH declared tracker's repository (#4080; the standing comment is the first's alone), because it is ONE value overwritten in place, where a comment stream grows. */
export const HEARTBEAT_ACTIONS_NAME = "GATE_LAST_TICK";
/**
 * ITS SIBLING FOR A READER WITH NO TOKEN (a11ign/a11ign#3896): the control plane's token has no scopes, and GitHub answers it `403` for an Actions variable
 * while it reads every public object of the repository. So the tick also EDITS one standing comment of the tracker repository, whose `updated_at` is the last
 * completion on GitHub's own clock. It is comment `HEARTBEAT_COMMENT_ID` on a11ign/a11ign#3880, a CLOSED issue, so the gate never offers it as a row (an open
 * unlabelled issue is a stall, #3212). Created by hand once, as the variable was, by `a11ign-ai-workers`: only a comment's author (or an admin) may edit it, and that
 * is the identity the work-tick unit's `GH_CONFIG_DIR` runs as. The tick only edits: a deleted comment fails loudly and is never recreated in a loop.
 */
export const HEARTBEAT_COMMENT_ID = 6026375754;
/** The first line of the comment body, so a reader (or a person) can tell the object from a stray comment. */
export const HEARTBEAT_COMMENT_MARKER = "<!-- gate-heartbeat -->";

/**
 * THE COMPLETION, WHERE SOMETHING OFF THIS HOST CAN READ IT (#3851, incident #3846 1c). `work-tick-completion.json` is a file on a machine that may be
 * frozen, so the control plane could not read it without an ssh into that machine. The value is the same epoch milliseconds the file holds, written
 * AFTER the file, and ONLY IF the file was written (a record that failed leaves the reader off this host with the stale value the file's reader has too), because the file is what `incident:gate-crash` reads on this host, and only from `finish`, so it means what the file means: a tick
 * that reached the end, not a tick that started.
 *
 * Two writes, each failing alone: the variable (the host's own readers) and the standing comment (the reader with no token, #3896). A write that fails is said on
 * stderr and changes nothing else, for the reason `finish` gives: the reader then sees a stale value, which is the outcome that counts. The variable must already
 * exist (`gh api -X POST repos/<repo>/actions/variables`) and so must the comment; a missing one fails here and says so. The standing comment is written in the first tracker's repository alone, because a PATCH through another repository's path is a 404 and its one reader reads that object only.
 * @param at epoch milliseconds
 * @param [readTrackers] the declared trackers; a seam so a test needs no project declaration @returns {void}
 */
export function writeHeartbeat(at: number, readTrackers: TrackerReader = () => homeProjectDeclaration().tracker): void {
  const trackers = trackersOrSay(readTrackers);
  if (trackers === null) return;
  for (const [index, { repo }] of trackers.entries()) {
    writeHeartbeatVariable({ at, repo });
    if (index === 0) writeHeartbeatComment({ at, repo });
  }
}

function trackersOrSay(readTrackers: TrackerReader): readonly TrackerRepository[] | null {
  try {
    return readTrackers();
  } catch (error) {
    process.stderr.write(`HEARTBEAT NOT WRITTEN to the tracker variable ${HEARTBEAT_ACTIONS_NAME}: ${whatGhSaid(error)}. A reader off this host will see the previous value.\n`);
    return null;
  }
}

/**
 * @param write @returns {void}
 * @param write.at the number
 * @param write.repo the string
 */
function writeHeartbeatComment({ at, repo }: HeartbeatWrite): void {
  try {
    editComment({ repo, id: HEARTBEAT_COMMENT_ID, body: heartbeatCommentBody(at), run: ghRun() });
  } catch (error) {
    process.stderr.write(`HEARTBEAT COMMENT NOT WRITTEN to ${repo} comment ${HEARTBEAT_COMMENT_ID}: ${whatGhSaid(error)}. A reader with no token will see the previous value.\n`);
  }
}

/**
 * The comment's body for one completion. It MUST differ on every tick: MEASURED 2026-10-06 on this very comment, an edit that changes nothing leaves
 * `updated_at` where it was, so a body that repeated would read as a gate that stopped. The epoch milliseconds are unique per completion; the ISO stamp is for a person.
 * @param at epoch milliseconds @returns {string}
 */
export function heartbeatCommentBody(at: number): string {
  return `${HEARTBEAT_COMMENT_MARKER}\n${at} ${new Date(at).toISOString()}\n`;
}

/**
 * @param write @returns {void}
 * @param write.at the number
 * @param write.repo the string
 */
function writeHeartbeatVariable({ at, repo }: HeartbeatWrite): void {
  try {
    rows().writeHeartbeatVariable({ repo, variable: HEARTBEAT_ACTIONS_NAME, value: String(at), run: ghRun() });
  } catch (error) {
    process.stderr.write(`HEARTBEAT NOT WRITTEN to ${repo} variable ${HEARTBEAT_ACTIONS_NAME}: ${whatGhSaid(error)}. A reader off this host will see the previous value.\n`);
  }
}
