// @ts-check
/**
 * The code host asked how a pull request stands, and how often it may be: at most every ten minutes each, within the pass's budget.
 */

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { PullMerge } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import { pullLabel } from "../../board-view/pull-label.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import type { Pass } from "../sweep.types.ts";

/** How long a pull request the tracker reads open is left unasked after the code host was asked about it, and how long its run must have been finished before the host is asked at all, in ms. */
export const OPEN_READ_MS = 10 * 60_000;

/**
 * Whether the host may be asked about the pull request at `url` now: it was not asked in the last {@link OPEN_READ_MS}, and the pass has a read left. When it may, the time is kept, so a pull request the host keeps failing to read cannot take the budget
 * of every pass from the ones behind it.
 * @param pass what the pass works on
 * @param url the pull request's address
 */
export function isAskDue(pass: Pass, url: string): boolean {
  const last = pass.memory.askedAt.get(url);
  const isAskedRecently = last !== undefined && pass.ctx.now() - last < OPEN_READ_MS;
  if (isAskedRecently || !pass.budget.take()) return false;
  pass.memory.askedAt.set(url, pass.ctx.now());
  return true;
}

/**
 * How the pull request at `url` ended, as the code host says it, or null when it cannot be asked. A host without `readPullMerge` is asked `readPullState`, which names the state alone.
 * @param context the pool
 * @param url the pull request's address
 */
export async function readEnded(context: PoolContext, url: string): Promise<PullMerge | null> {
  const asked = await attemptAsync(() => askHost(context.codeHost, url));
  const key = `ended ${url}`;
  if (asked.ok) readAnswered(context, key);
  else readMissed(context, { key, service: "github", words: `pull merges: ${pullLabel(url)} could not be read from the code host: ${messageOf(asked.error)}`, undone: "how pull requests ended is not recorded", everyMs: OPEN_READ_MS });
  return asked.ok ? asked.value : null;
}

/**
 * The code host's answer for the pull request at `url`, from `readPullMerge` or, for a host without it, from `readPullState`.
 * @param codeHost the board's code host plugin
 * @param url the pull request's address
 */
async function askHost(codeHost: CodeHost, url: string): Promise<PullMerge | null> {
  if (codeHost.readPullMerge !== undefined) return codeHost.readPullMerge(url);
  const stateText = await codeHost.readPullState(url);
  const state = stateText?.toLowerCase();
  return isPullState(state) ? { state, mergedAt: null, mergeCommit: null, closedAt: null } : null;
}

/** The states a code host says a pull request is in. */
const PULL_STATES: ReadonlySet<string> = new Set(["open", "merged", "closed"]);

/**
 * Whether the host's state, lowercased, is one a pull request can be in. PURE.
 * @param text the state the host said, or none
 */
function isPullState(text: string | undefined): text is PullMerge["state"] {
  return text !== undefined && PULL_STATES.has(text);
}
