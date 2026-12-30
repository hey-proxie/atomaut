// @ts-check
/**
 * The stalls source of the board's signals (A11-552). Each tracker refresh it takes every run of the queue that is not finished, or is between passes of a repeating plan step (HEY-140), and every open pull request of the repositories the reviewer watches, works out the last event
 * of each (`detect.ts`), and writes a `stalled` signal (`../board-signals/store.ts`) for each one that has had none for longer than its kind's `tickets.stallTimeoutHours`. It is the catch-all: it asks only how long since anything
 * happened, so a stall of a shape no detector knows is listed too. A draft, and a pull request from an author outside the organisation, are left out as `ticketless-pulls` leaves them: each waits on its own author.
 *
 * SPECIFIC DETECTORS KEEP PRIORITY. It runs after the other sources and leaves out a target one of their signals already names, a run the queue already explains (a card that reads Needs you, a crashed run, a wait on a person, a
 * session ask), and a pull request whose run is itself a target or is explained, so A11-554 never files a second ticket for one stall.
 *
 * A READ THAT FAILED IS A STATED UNKNOWN, NOT A CLEAR: a repository whose list could not be read keeps the signals the last sweep wrote for its pull requests, and so does a pull request, or a run holding one, whose state could not
 * be read. A queue or an answers file that cannot be read THROWS before anything is written, which `syncBoardSignals` logs, and the last list stands.
 */
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isWaitingOnPerson } from "../board-view/waits/person-wait.ts";
import { frozenMatcher } from "../host-pressure/relief.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { loadAnswers, sessionAnswersPath } from "../session-asks/session-answers.ts";
import { waitingRunAsks } from "../session-asks/session-asks.ts";
import { isHandedOffTo } from "../ticketless-pulls/hand-off-ledger.ts";
import { reviewedRepositories } from "../ticketless-pulls/sweep.ts";
import type { WatchedRepositories } from "../ticketless-pulls/sweep.types.ts";
import { isExplainedBy, pullLastEvent, pullStall, runStall } from "./detect.ts";
import type { PullEvents } from "./detect.types.ts";
import type { CoverTest, Reads, Sweep, Watch } from "./sweep.types.ts";

/**
 * Write the stalls signals of `context`'s board. Only a board with a reviewer reads pull requests, as the reviewer's own sweep does (`reviewNewHeads`): no other loads the reviewer's gate, which names the repositories. With none,
 * the runs are still read, and the pull request signals kept from when there was one are dropped, since nothing reads them any more.
 * @param context the board
 * @param repositoriesOf the watched repositories, the reviewer's own by default
 */
export async function syncStalls(context: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  const { stateDir } = context.settings;
  const signals = loadSignals(stateDir);
  const last = signals.filter(({ kind }) => kind === "stalled");
  const found = await stallSignals(context, last, repositoriesOf);
  const others = signals.filter(({ kind }) => kind !== "stalled");
  const written = found.filter((signal) => !isExplainedBy(signal.target ?? "", others));
  if (written.length > 0 || last.length > 0) setSignals(stateDir, "stalls", written);
}

/**
 * Every stall of `context`'s board: its runs', and, with a reviewer, its watched pull requests'.
 * @param context the board
 * @param last the stalled signals the last sweep wrote
 * @param repositoriesOf the watched repositories
 */
async function stallSignals(context: PoolContext, last: readonly BoardSignal[], repositoriesOf: WatchedRepositories): Promise<BoardSignal[]> {
  const queue = context.store.get();
  const asked = waitingRunAsks(queue, loadAnswers(sessionAnswersPath(context.settings.stateDir))).map(({ key }) => key);
  const watched = context.reviewer === undefined ? [] : await watchedPulls(context, repositoriesOf);
  const reads = await readPulls(context, queue.entries, watched === null ? [] : watched.flatMap((watch) => (watch.urls === null ? [] : watch.urls)));
  const sweep: Sweep = { context, queue, last, reads, explained: new Set([...explainedKeys(queue.entries, new Set(asked)), ...queue.entries.filter(frozenMatcher(context.settings.stateDir)).map(({ ticket }) => ticket.key)]) };
  return [...runSignals(sweep), ...(watched === null ? keepPulls(last, () => true) : watched.flatMap((watch) => watchSignals(sweep, watch)))];
}

/**
 * The keys of the runs the queue already explains with an item of its own, which `needs_attention` lists: a card that reads Needs you, a crashed run, a run that waits on a person, and a run with a session ask. PURE.
 * @param entries the runs
 * @param asked the keys of the runs with a session ask
 */
function explainedKeys(entries: readonly Entry[], asked: ReadonlySet<string>): ReadonlySet<string> {
  const explained = entries.filter((entry) => asked.has(entry.ticket.key) || entry.outcome?.kind === "crashed" || isWaitingOnPerson(entry) || runStatus(entry, entries) === "needs-you");
  return new Set(explained.map(({ ticket }) => ticket.key));
}

/**
 * The open pull requests of each watched repository, or null (logged) when the repositories themselves could not be read, which keeps every last pull request signal. A repository whose own list could not be read is
 * one `Watch` with no urls, so only its signals are kept.
 * @param context the board
 * @param repositoriesOf the watched repositories
 */
async function watchedPulls(context: PoolContext, repositoriesOf: WatchedRepositories): Promise<readonly Watch[] | null> {
  try {
    const repositories = await repositoriesOf(context);
    return await Promise.all(repositories.map((repository) => watchOf(context, repository)));
  } catch (error) {
    log(`board signals: stalls could not read the watched repositories: ${messageOf(error)}`);
    return null;
  }
}

/**
 * One watched repository and its open pull requests, with no urls (logged) when its list could not be read, so that the failure stays that repository's.
 * @param context the board
 * @param repository the repository, as `owner/name`
 */
async function watchOf(context: PoolContext, repository: string): Promise<Watch> {
  try {
    return { repository, urls: await context.codeHost.openPullUrlsOf(repository) };
  } catch (error) {
    log(`board signals: stalls could not read the open pull requests of ${repository}: ${messageOf(error)}`);
    return { repository, urls: null };
  }
}

/**
 * The review state of each of `urls` and each open pull request a run of `entries` holds, read once each. A read that fails, as one of an unloaded gate does, is null.
 * @param context the board
 * @param entries the runs
 * @param urls the watched repositories' open pull requests
 */
async function readPulls(context: PoolContext, entries: readonly Entry[], urls: readonly string[]): Promise<Reads> {
  const wanted = [...new Set([...urls, ...entries.flatMap((entry) => openPulls(entry).map(({ url }) => url))])];
  const states = await Promise.all(wanted.map((url) => readStateOrNull(context, url)));
  return new Map(wanted.map((url, at) => [url, states[at]]));
}

/**
 * The host's read of the pull request at `url`, or null when it cannot be read.
 * @param context the board
 * @param url the pull request
 */
async function readStateOrNull(context: PoolContext, url: string): Promise<ReviewState | null> {
  try {
    return await context.codeHost.readReviewState(url);
  } catch {
    return null;
  }
}

/**
 * The last event of each pull request of `reads`, null where it was not read or says no time. PURE.
 * @param reads the pull requests as read
 */
const eventsOf = (reads: Reads): PullEvents => new Map([...reads].map(([url, state]) => [url, state === null ? null : pullLastEvent(state.view)] as const));

/**
 * The `stalled` signals of the runs of the sweep that are not explained and that {@link runStall} finds stalled; the last one written for a run whose pull request could not be read.
 * @param sweep what the sweep reads
 */
function runSignals(sweep: Sweep): BoardSignal[] {
  const { context, queue, last, reads, explained } = sweep;
  const stalls = { queue, pulls: eventsOf(reads), now: context.now(), timeouts: context.settings.stallTimeoutHours };
  return queue.entries.filter((entry) => !explained.has(entry.ticket.key)).flatMap((entry) => {
    const reading = runStall(entry, stalls);
    if (reading === "unknown") return last.filter(({ target }) => target === entry.ticket.key);
    return reading.signal === null ? [] : [reading.signal];
  });
}

/**
 * The signals the last sweep wrote for the pull requests whose address `belongs`: what a read that could not be made leaves standing. PURE.
 * @param last the stalled signals the last sweep wrote
 * @param isCovered whether a pull request's address is one the read covered
 */
const keepPulls = (last: readonly BoardSignal[], isCovered: CoverTest): BoardSignal[] =>
  last.filter(({ target }) => target !== undefined && target.startsWith("https://") && isCovered(target));

/**
 * The `stalled` signals of one watched repository's open pull requests: none for a draft, an outside author's, one the board handed off to a ticket still on the queue (HEY-157), or one whose run is itself a target; the last ones written where its list could not be read.
 * @param sweep what the sweep reads
 * @param watch the repository and its open pull requests
 */
function watchSignals(sweep: Sweep, watch: Watch): BoardSignal[] {
  const { repository, urls } = watch;
  if (urls === null) return keepPulls(sweep.last, (url) => url.startsWith(`https://github.com/${repository}/pull/`));
  return urls.flatMap((url) => pullSignalOf(sweep, url));
}

/**
 * The signal of the pull request at `url` as a list of one or none: the last one written for it when its state or its time could not be read.
 * @param sweep what the sweep reads
 * @param url the pull request's address
 */
function pullSignalOf(sweep: Sweep, url: string): BoardSignal[] {
  const { context, last, reads } = sweep;
  const state = reads.get(url) ?? null;
  const event = state === null ? null : pullLastEvent(state.view);
  if (state === null || event === null) return last.filter(({ target }) => target === url);
  const holder = heldBy(context, url);
  if (state.trust !== "inside" || state.view.isDraft === true || isLeftToOthers(sweep, url, holder)) return [];
  const signal = pullStall({ url, holder: holder ?? null, last: event }, { now: context.now(), hours: context.settings.stallTimeoutHours.pull });
  return signal === null ? [] : [signal];
}

/**
 * Whether another item already stands for the pull request at `url`: the run that holds it (`holder`), or the ticket the board handed it off to (HEY-157), which is still on the queue.
 * @param sweep what the sweep reads
 * @param url the pull request's address
 * @param holder the run that holds the pull request, if one does
 */
const isLeftToOthers = (sweep: Sweep, url: string, holder: Entry | undefined): boolean =>
  holder === undefined ? isHandedOffTo(sweep.context, url) : isCovered(sweep, holder);

/**
 * Whether the run that holds a pull request already stands for it: a run not finished is the target of the stall, its pull requests being part of it, and a run the queue explains is that item's.
 * @param sweep what the sweep reads
 * @param holder the run that holds the pull request, if one does
 */
const isCovered = (sweep: Sweep, holder: Entry | undefined): boolean =>
  holder !== undefined && (holder.phase !== "finished" || sweep.explained.has(holder.ticket.key));
