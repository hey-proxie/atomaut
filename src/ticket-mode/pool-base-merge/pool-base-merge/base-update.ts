// @ts-check
/** What the board does about one open pull request that conflicts with its base or is behind it: ask the host's merge, wait, or leave it. */
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import { doesResumeOnConflict } from "../../board-view/pull-status-and-notes/pull-watch.ts";
import { parsePull } from "../../board-view/pull-url.ts";
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { askUpdate } from "../../pool-checks/pool-checks.ts";
import type { BaseMerge } from "../../pool-settle/pool-outcome.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isConflictRoundLeft } from "../../queue/rounds/queue-conflict-rounds.ts";
import { isRestackProblemNote } from "../../stacked-pulls/stack-restack.ts";
import { rememberBase } from "./base-record.ts";
import type { BaseMergeSettle, RefusalInput, StopBeforeAskInput, WasTriedInput } from "./base-update.types.ts";
import { conflictListingOf } from "./conflict-decision.ts";
import type { ConflictListing } from "./conflict-decision.types.ts";
import type { OpenPull } from "./kept-reads.types.ts";
import { doesOwnPull, hasWorkspace } from "./run-standing.ts";

/** How long the host's merge of a base may leave a pull request at the head it was read at, before the board takes the conflict as real: GitHub answers 202 when it starts the merge, and a merge it then fails leaves the head where it was. */
export const MERGE_GRACE_MS = 10 * 60_000;

/**
 * What the board does about one open pull request of `entry`'s ticket that conflicts with its base or is behind it. Answers once the update was asked and its outcome recorded ({@link BaseMerge}), so the caller's pass sees the record: null when no files are to be listed, and otherwise the listing of a real conflict's files, which
 * settles once the record says what is decided, and which the caller answers by deciding the round again.
 *
 * It does nothing for a pull request that is not open, one the host does not say the head of, one in the merge queue, one of a run stacked in its repository (its restack keeps it current), one whose card says what its restack could not do (a hand-made stack's member is asked about once), a host that cannot update a branch, and a pull
 * request it has done its part for at this head. A run that holds a workspace is not pushed to: the pull request is recorded as waiting, once, and answered when the run ends. A pull request that is behind is updated the same way before the merge queue takes it. Otherwise the host merges the base in: `updated` is recorded and the
 * armed auto-merge carries on from the new head; `conflict` starts the listing of the files; `up-to-date` means the read was stale and records nothing, so the next head is looked at; a refusal is said once and asked again on the next sweep.
 * The run's own pull request is answered by the watch (a parked run is woken on a conflict), so only another pull request of the ticket waits on the worker.
 * @param context the pool's context
 * @param entry the run
 * @param pull the open pull request and what the board read of it
 */
export async function mergeBaseInto(context: PoolContext, entry: Entry, pull: OpenPull): Promise<ConflictListing | null> {
  const { url, read } = pull;
  const { head } = read;
  const kind = needOf(read);
  const isUpdatable = context.codeHost.updateBranch !== undefined && !shouldSkipStackedOrProblem(entry, url);
  if (kind === null || head === null || !isUpdatable) return null;
  const known = context.baseMerges.get(url);
  const isUnmoved = isAcceptedButUnmoved(context, known, head);
  if (isUnmoved && kind === "merging") return conflictListingOf(context, entry, { url, read: { ...read, head } });
  if (shouldStopBeforeAsk({ ctx: context, entry, pull, kind, head, known, unmoved: isUnmoved })) return null;
  return settleUpdate({ ctx: context, entry, pull, head, known, kind, result: await askUpdate(context, url, head) });
}

function shouldStopBeforeAsk({ ctx: context, entry, pull, kind, head, known, unmoved }: Readonly<StopBeforeAskInput>): boolean {
  if (!unmoved && wasTriedAt({ known, head, entry, url: pull.url, now: context.now() })) return true;
  if (isBehindOnRed(kind, entry.checkHeads?.[pull.url], head)) return true;
  if (!hasWorkspace(entry)) return false;
  if (!doesOwnPull(entry, pull.url)) rememberBase({ ctx: context, entry, url: pull.url, base: pull.read.base, next: { head, step: "waiting" } });
  return true;
}

/**
 * Whether the pull request `url` is one the base merge skips: one whose repository is not known, the run's own stack base, or one whose restack could not
 * be done, so a person is asked about it once.
 * @param entry the run
 * @param url the pull request's address
 */
function shouldSkipStackedOrProblem(entry: Entry, url: string): boolean {
  const repository = parsePull(url)?.repo;
  return repository === undefined || entry.stackBase?.repo === repository || isRestackProblemNote(entry.retargets?.[url] ?? "");
}

/**
 * Whether the pull request is behind and held red on main at a head that is not this run's, so it is not brought up to date until main is green:
 * merging a branch that is only behind would take the red in.
 * @param kind the step the read needs
 * @param held the check head recorded for the pull request, when there is one
 * @param head its current head
 */
function isBehindOnRed(kind: "merging" | "behind", held: CheckHead | undefined, head: string): boolean {
  return kind === "behind" && held?.step === "not-ours" && held.head === head;
}

/**
 * What the host's answer to the base merge settles to: `updated` records the step and is done, `up-to-date` records nothing (the read was stale and the
 * next head is looked at), `refused` records the refusal and says it once, and `conflict` returns the listing of the files.
 * @param settling what the base merge's answer is settled with
 * @param settling.ctx the pool
 * @param settling.entry the run
 * @param settling.pull its pull request
 * @param settling.pull.url the URL of its pull request
 * @param settling.pull.read the feedback read for it
 * @param settling.head its current head
 * @param settling.known what is recorded of the base merge
 * @param settling.kind the step the base merge needs
 * @param settling.result the host's answer to the update
 */
function settleUpdate({ ctx: context, entry, pull: { url, read }, head, known, kind, result }: BaseMergeSettle): ConflictListing | null {
  if (result.kind === "conflict") return conflictListingOf(context, entry, { url, read: { ...read, head } });
  if (result.kind === "updated") rememberBase({ ctx: context, entry, url, base: read.base, next: { head, step: kind } });
  else if (result.kind === "refused") settleRefusal({ ctx: context, entry, url, head, known, base: read.base, reason: result.reason });
  return null;
}

function settleRefusal({ ctx: context, entry, url, head, known, base, reason }: RefusalInput): void {
  const baseName = base ?? "its base";
  if (!(known?.step === "refused" && known.head === head && known.reason === reason)) log(`${entry.ticket.key}: ${url} could not be brought up to date with ${baseName} (${reason}); the next watch asks again`);
  context.baseMerges.set(url, { head, step: "refused", reason, at: known?.step === "refused" && known.head === head ? known.at : context.now() });
}

/**
 * What an open pull request needs of its base, as the step the board records for it: `merging` for a conflict, `behind` for a branch that only lags. Null for one that needs neither, one that is not open, one the host does not say the head of, and one in the merge queue. PURE.
 * @param read the pull request's feedback as the host reports it
 */
export function needOf(read: PullFeedback): "merging" | "behind" | null {
  if (read.state !== "open" || read.head === null || read.queue?.queued === true) return null;
  if (read.conflicting) return "merging";
  return read.behind === true ? "behind" : null;
}

/**
 * Whether the board's merge of the base (or a refusal of it) has stood at the head the pull request is still read at for longer than {@link MERGE_GRACE_MS}: the host accepted the merge and never made it. PURE over the clock.
 * @param context the pool's context, with its clock
 * @param known what is recorded of the base merge
 * @param head the head the pull request is read at
 */
function isAcceptedButUnmoved(context: PoolContext, known: BaseMerge | undefined, head: string): boolean {
  const waited = context.now() - (known?.at ?? context.now());
  return known?.head === head && ["merging", "refused", "behind"].includes(known.step) && waited >= MERGE_GRACE_MS;
}

/**
 * Whether the board has done what it does for `head` already: a try that made a decision (an update, a real conflict), a wait for a worker that still holds the branch is not one, nor is a refusal, the cap is while no round is left, and a conflict held for a person is while the run stays one no worker is woken for.
 * A conflict held for a person is decided again once the run is one the board answers (a Respond, an approval): the round then names the files and the merge command.
 * A conflict held for the cap is read again once it is old enough for the base to have moved, as a merge the host accepted is: a base that moved earns a round.
 * @param given the base merge's record and the pull request's head, run, address and the time now
 * @param given.known what is recorded of the base merge
 * @param given.head the head the pull request is read at
 * @param given.entry the run
 * @param given.url the pull request's address
 * @param given.now the time now
 */
function wasTriedAt({ known, head, entry, url, now }: Readonly<WasTriedInput>): boolean {
  if (known === undefined || known.head !== head || ["waiting", "refused"].includes(known.step)) return false;
  if (known.step === "held") return !doesResumeOnConflict(entry);
  if (known.step !== "capped") return true;
  return !isConflictRoundLeft(entry, { [url]: { base: known.baseSha ?? null } }) && now - (known.at ?? now) < MERGE_GRACE_MS;
}
