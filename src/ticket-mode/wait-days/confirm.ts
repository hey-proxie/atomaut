/**
 * Whether a long wait is on files that merged without the board knowing (HEY-33). The board lets go of a pull request's files as soon as its `pullStates` says it merged, so the wait A11-298 was about, one still held for a pull
 * request that had merged, is one the board never read merged. The code host is asked instead.
 *
 * AN ORDINARY MERGE IS NOT ONE: the board reads it and releases the hold within minutes, so a pull request counts only when the host says merged twice, {@link CONFIRM_MS} apart, while a run still waits on it.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { LONG_WAIT_MS } from "../board-view/long-waits.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { waitLength, type RecordedWait } from "./record.ts";

/** How far apart the two reads that say merged must be, and how often one pull request is asked about. */
export const CONFIRM_MS = 10 * 60_000;

/** What a pool has asked of one pull request: when last, when the host first said merged, and whether a second read since agreed. */
type Asked = { at: number; mergedAt?: number; confirmed?: true };

const ASKED = new WeakMap<PoolContext, Map<string, Asked>>();

/** The pull requests two reads of the host have said merged, for the pool of `ctx`. */
export function confirmedMerges(ctx: PoolContext): ReadonlySet<string> {
  return new Set([...(ASKED.get(ctx) ?? [])].flatMap(([url, asked]) => (asked.confirmed ? [url] : [])));
}

/**
 * Ask the code host about the pull request of each of the `held` waits that is near the two hours and not known merged, at most once every {@link CONFIRM_MS} for each. The pass does not wait for the answer: a later one reads it.
 * `at` is the pass's time, and `ctx` the pool whose code host is asked.
 */
export function askAboutLongWaits(ctx: PoolContext, held: readonly RecordedWait[], at: number): void {
  const pulls = ASKED.get(ctx) ?? new Map<string, Asked>();
  ASKED.set(ctx, pulls);
  forgetUnwaited(pulls, held);
  for (const wait of held) {
    if (wait.pull !== undefined && isWorthAsking(wait, pulls.get(wait.pull), at)) void ask(ctx, wait.pull, at);
  }
}

/**
 * Forget what the host said of each of `pulls` not yet confirmed that no `held` wait names any more: two reads count only while a run waits, so one taken during an earlier wait is not the first of a later one. When each was
 * last asked about is kept, so a wait that comes back does not ask again early.
 */
function forgetUnwaited(pulls: Map<string, Asked>, held: readonly RecordedWait[]): void {
  const waitedOn = new Set(held.map(({ pull }) => pull));
  for (const [url, asked] of pulls) {
    if (!asked.confirmed && !waitedOn.has(url)) pulls.set(url, { at: asked.at });
  }
}

/** Whether `wait` is long enough for a second read to come in by the two hours, and its pull request, `asked` about before or not, is due another at `at`. PURE. */
const isWorthAsking = (wait: RecordedWait, asked: Asked | undefined, at: number): boolean =>
  !wait.merged && waitLength(wait) >= LONG_WAIT_MS - CONFIRM_MS && asked?.confirmed === undefined && (asked === undefined || at - asked.at >= CONFIRM_MS);

/** Read the state of `url` at `at` and note what the host of `ctx` said. A read that fails is said, keeps what was noted, and is tried again when the next is due. */
async function ask(ctx: PoolContext, url: string, at: number): Promise<void> {
  const pulls = ASKED.get(ctx);
  const before = pulls?.get(url);
  const asking = { ...before, at };
  pulls?.set(url, asking);
  const read = await attemptAsync(() => ctx.codeHost.readPullState(url));
  if (!read.ok || read.value === null) {
    log(`a run has waited long on the files of ${url}, and its state could not be read${read.ok ? "" : ` (${messageOf(read.error).split("\n")[0]})`}, so the wait is not recorded as on merged files`);
    return;
  }
  if (pulls?.get(url) === asking) pulls.set(url, answered(before, read.value, at));
}

/** What is noted of a pull request the host said is in `state` at `at`, after what was noted `before`. PURE. */
function answered(before: Asked | undefined, state: string, at: number): Asked {
  if (state !== "MERGED") return { at };
  const mergedAt = before?.mergedAt ?? at;
  return at - mergedAt >= CONFIRM_MS ? { at, mergedAt, confirmed: true } : { at, mergedAt };
}
