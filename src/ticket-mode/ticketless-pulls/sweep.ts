// @ts-check
/**
 * The ticketless-pulls source of the board's signals (A11-542). Each tracker refresh it reads the open pull requests of the repositories the reviewer watches (`reviewedRepositoriesOf`, the reviewer's own set) and writes a
 * `ticketless-pull` signal (`../board-signals/store.ts`) for each one no ticket holds that a review or a red check has blocked at its head for longer than `needs_attention`'s limit (`detect.ts`). A ticket's own pull request
 * is left out: `needs-you`, `pull-red` and `not-merging` cover it. So is an outside author's, which waits on its author, and a draft, which its author is still working on.
 *
 * IT HANDS OFF TWO CASES (HEY-157): a pull request with changes requested at its head, or approved and conflicting, gets a ticket the board files and queues (`hand-off-sweep.ts`) instead of a card. The card is raised only when the board cannot file or queue it.
 *
 * IT ALSO ANSWERS ONE BLOCK ITSELF (A11-618): an approved, armed pull request that sits BLOCKED behind a cancelled run of its required check has the cancelled run rerun (`cancelled-gate.ts`), as a ticket's pull request does, and a pull request the board
 * stopped rerunning is listed. The reruns it took are kept per pull request and head (`rerun-tries.ts`), dropped with a pull request that is gone or a head that moved, and kept for one whose reading failed.
 *
 * AND A FAILED CHECK (HEY-635): the failed jobs are rerun once for the head, and a head still red, or one that cannot be rerun, is listed under needs you (`red-gate.ts`). Each listing and its end is logged.
 *
 * AND ONE REMOVAL (HEY-545): an approved pull request that was armed when it entered the merge queue, and was taken out because GitHub could not start a job, is put back once for its head (`unstarted-removal.ts`).
 *
 * A READ THAT FAILED IS A STATED UNKNOWN, NOT A CLEAR: a repository whose list, or a pull request whose state or feedback, could not be read keeps the signal the last sweep wrote for it.
 */
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { logListings } from "../board-signals/listing-log.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { inPersonsHandsOf } from "../followed-pulls/following.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { answerCancelledGate } from "./cancelled-gate.ts";
import { repositoryLead, ticketlessLead, ticketlessSignal } from "./detect.ts";
import { HandOffs } from "./hand-off-sweep.ts";
import type { GateAnswer, GateStop, PullTries, RerunTries } from "./index.types.ts";
import { answerRedGate } from "./red-gate.ts";
import type { RedVerdict } from "./red-gate.types.ts";
import { entryAt, loadRerunTries, saveRerunTries } from "./rerun-tries.ts";
import type { OutsidersPull, PullReading, PullSnapshot, Sweep, UrlPredicate, WatchedRepositories } from "./sweep.types.ts";
import { answerUnstartedRemoval } from "./unstarted-removal.ts";
/** The boards whose sweep is running now: a refresh that starts while the last one's sweep is still filing leaves it to finish, rather than hand a pull request off a second time beside it. */
const running = new WeakMap<PoolContext, number>();

/** How long a sweep is waited for (ms): one that has not ended by then is taken for hung, and the next refresh runs beside it, so that the signals do not go stale for good. */
const HUNG_MS = 15 * 60 * 1000;
/**
 * Write the ticketless-pulls signals of `context`'s board from the open pull requests of `repositoriesOf`'s repositories. Only a board with a reviewer reads them, as the reviewer's own sweep does (`reviewNewHeads`): no other
 * loads the reviewer's gate, which names the repositories. With no reviewer, signals kept from when there was one would say what nothing reads any more, so they are cleared; a board that has none writes nothing.
 */
export async function syncTicketlessPulls(context: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  const { stateDir: stateDirectory } = context.settings;
  const last = loadSignals(stateDirectory).filter(({ kind }) => kind === "ticketless-pull");
  if (context.reviewer === undefined) return last.length === 0 ? undefined : setSignals(stateDirectory, "ticketless-pulls", []);
  if ((running.get(context) ?? 0) > context.now() - HUNG_MS) return;
  running.set(context, context.now());
  return sweepGuarded(context, last, repositoriesOf);
}

/** One sweep of `context`'s board with the `last` signals written and the watched repositories of `repositoriesOf`, which no other sweep of it runs beside: its board is free for the next sweep when this one ends, whatever way it ends. */
async function sweepGuarded(context: PoolContext, last: readonly BoardSignal[], repositoriesOf: WatchedRepositories): Promise<void> {
  try {
    await sweepAll(context, last, repositoriesOf);
  } finally {
    running.delete(context);
  }
}

/** Write the signals of every repository `repositoriesOf` names for `context`'s board, given the `last` ones written, and the reruns and hand-offs the sweep carries. */
async function sweepAll(context: PoolContext, last: readonly BoardSignal[], repositoriesOf: WatchedRepositories): Promise<void> {
  const { stateDir: stateDirectory } = context.settings;
  const sweep: Sweep = { ctx: context, last, self: await context.codeHost.readOwnLogin(), kept: readKeptTries(stateDirectory), next: new Map(), handOffs: HandOffs.open(context) };
  const signals: BoardSignal[] = [];
  const repositories = await repositoriesOf(context);
  for (const repository of untilStop(repositories)) signals.push(...(await repositorySignals(sweep, repository)));
  if (isBoardStopping()) return;
  setSignals(stateDirectory, "ticketless-pulls", signals);
  logListings("ticketless", listedRed(last), listedRed(signals));
  if (sweep.kept !== null) saveRerunTries(stateDirectory, Object.fromEntries(sweep.next));
  sweep.handOffs?.close();
}

/** The items of `signals` that are a red pull request's in scope: the ones that say their own lane. PURE. */
const listedRed = (signals: readonly BoardSignal[]): BoardSignal[] => signals.filter(({ lane }) => lane !== undefined);

/** The reruns kept in `stateDirectory`, or null, said in the board's log, when the file cannot be read: the signals do not wait on it, and the board reruns nothing while it cannot tell what it already reran. */
function readKeptTries(stateDirectory: string): RerunTries | null {
  try {
    return loadRerunTries(stateDirectory);
  } catch (error) {
    log(`ticketless: the board's record of its reruns cannot be read, so it reruns none (${messageOf(error)})`);
    return null;
  }
}

/** The reviewer's repositories of the board `context`, from its `settings.clones` (`reviewer-port.ts`). THROWS where the reviewer's gate does not load. */
export async function reviewedRepositories(context: PoolContext): Promise<readonly string[]> {
  const { clones } = context.settings;
  return reviewedRepositoriesOf(clones, await warmOrigins(clones, context.deps.originRun));
}

/** The signals of `repository`'s open pull requests in `sweep`; the last ones written for it when its list could not be read. */
async function repositorySignals(sweep: Sweep, repository: string): Promise<BoardSignal[]> {
  const urls = await sweep.ctx.codeHost.openPullUrlsOf(repository);
  if (urls === null) {
    keepUnread(sweep, (url) => url.toLowerCase().startsWith(`https://github.com/${repository}/pull/`.toLowerCase()));
    return sweep.last.filter(({ reason }) => reason.startsWith(repositoryLead(repository)));
  }
  const signals: BoardSignal[] = [];
  for (const url of untilStop(urls)) signals.push(...signalOf(sweep, url, await readPull(sweep, url, repository)));
  return signals;
}

/** The signal `reading` of the pull request at `url` comes to in `sweep`, as a list of one or none: the last one written for it when the reading is unknown. PURE. */
function signalOf(sweep: Sweep, url: string, reading: PullReading): BoardSignal[] {
  const signal = reading === "unknown" ? sweep.last.find(({ reason }) => reason.startsWith(ticketlessLead(url))) : reading.signal;
  return signal === undefined || signal === null ? [] : [signal];
}

/**
 * What the pull request at `url` of `repository` comes to on `sweep`'s board: no signal when a ticket holds it, at `url` or at the address `repository` gives it (the name it had before a transfer), its author is outside the org or it is a draft; else no signal while a ticket the board filed holds it (HEY-157), else its signal from its review state and its feedback, read leaving
 * out `self`, the board's own account, after the board has answered its cancelled runs (A11-618). Unknown when a read answered "could not ask", or `self` could not be read for the feedback; the reruns kept for it are then kept.
 */
async function readPull(sweep: Sweep, url: string, repository: string): Promise<PullReading> {
  const { ctx, self } = sweep;
  if (heldBy(ctx, url) !== undefined || heldBy(ctx, configuredUrl(repository, url)) !== undefined) return leftAlone(sweep, url);
  const state = await ctx.codeHost.readReviewState(url);
  if (state === null) return unknownReading(sweep, url);
  if (state.view.isDraft === true) return leftAlone(sweep, url);
  const feedback = await feedbackOf(ctx.codeHost, url, self);
  if (state.trust !== "inside") return outsidersReading(sweep, { url, state, feedback });
  if (feedback === "unknown") return unknownReading(sweep, url);
  return answeredReading(sweep, { url, state, feedback });
}

/** What the pull request `read` comes to on `sweep`'s board once the board has answered its cancelled runs and the merge queue's removal of it. */
async function answeredReading(sweep: Sweep, read: PullSnapshot): Promise<PullReading> {
  const answer = await answerRead(sweep, read);
  if (answer.tries !== undefined) keepTries(sweep, read.url, answer.tries);
  await answerUnstartedRemoval(sweep.ctx, read);
  return handedReading(sweep, read, answer.stop);
}

/** The reading on `sweep`'s board of the pull request `read`, after the board's answer to its cancelled runs (`stop`): no signal while a ticket the board filed holds it (HEY-157), none but the `stop`'s and no ticket for one a person has the board follow (`follow_pr`), whose causes `needs_attention` lists as `followed-pull` at once, unknown when the hand-off could not be read, else its signal, with the words of the failed hand-off when the board could not file or queue the ticket. */
async function handedReading(sweep: Sweep, read: Readonly<PullSnapshot>, stop: GateStop | undefined): Promise<PullReading> {
  const followed = inPersonsHandsOf(sweep.ctx, read.url);
  if (followed === "unknown") return unseenReading(sweep);
  if (followed) return { signal: stop === undefined ? null : ticketlessSignal({ ...read, stop }, sweep.ctx.now()) };
  const handed = (await sweep.handOffs?.answer(read)) ?? "none";
  if (handed === "unknown") return unseenReading(sweep);
  if (handed === "handed") return { signal: null };
  const red = await answerRed(sweep, read);
  if (red?.isUnread === true) return unseenReading(sweep);
  return { signal: ticketlessSignal({ ...read, stop, red, ...(handed !== "none" && { failedHandOff: handed.failed }) }, sweep.ctx.now()) };
}

/** What the board does about the failed checks of the pull request `read`, which no ticket holds and nobody follows (HEY-635), with what `sweep` kept of it. */
function answerRed(sweep: Sweep, read: Readonly<PullSnapshot>): Promise<RedVerdict | undefined> {
  const { url, state } = read;
  const tries = sweep.kept === null ? "unread" : sweep.next.get(url) ?? entryAt(sweep.kept, url, state.head);
  return answerRedGate(sweep.ctx, { ...read, tries, keep: (next) => keepTries(sweep, url, next) });
}

/** An outside author's pull request (`url`, `state`, `feedback`) waits on its author, so no signal of `sweep` comes of it; the merge queue's removal of it is answered all the same (HEY-545). */
async function outsidersReading(sweep: Sweep, { url, state, feedback }: OutsidersPull): Promise<PullReading> {
  if (feedback !== "unknown") await answerUnstartedRemoval(sweep.ctx, { url, state, feedback });
  return leftAlone(sweep, url);
}

/** What the board does about the cancelled runs of the pull request at `url`, read as `state` and `feedback`: nothing when the two were read at different heads (a push came between them, and the next sweep reads again), or when `sweep` could not read what it kept. */
async function answerRead(sweep: Sweep, { url, state, feedback }: PullSnapshot): Promise<GateAnswer> {
  if (sweep.kept === null) return { tries: undefined, stop: undefined };
  if (state.head !== feedback.head) return { tries: sweep.kept[url], stop: undefined };
  return answerCancelledGate(sweep.ctx, { url, read: feedback }, sweep.kept);
}

/** The reading of a pull request at `url` that no signal comes of (a ticket holds it, its author is outside the org, or it is a draft), with the reruns `sweep` kept for it carried forward: it may come back at the same head, and the bound is then still spent. */
function leftAlone(sweep: Sweep, url: string): PullReading {
  keepTriesOf(sweep, (kept) => kept === url);
  return { signal: null };
}

/** Carries `tries` forward in `sweep` for the pull request at `url`, and writes them at once when the board just acted: a sweep that fails after a rerun must not forget it, or the next one would rerun again past the bound. */
function keepTries(sweep: Sweep, url: string, tries: PullTries): void {
  sweep.next.set(url, tries);
  if (sweep.kept !== null && tries !== sweep.kept[url]) saveRerunTries(sweep.ctx.settings.stateDir, { ...sweep.kept, ...Object.fromEntries(sweep.next) });
}

/** The unknown reading, on `sweep`, of a pull request whose hand-off could not be settled, or whose runs could not be read after a rerun (HEY-635): the reruns the sweep took for it stand, and the hand-offs it did not see are kept. */
function unseenReading(sweep: Sweep): "unknown" {
  sweep.handOffs?.keepUnseen();
  return "unknown";
}

/** The unknown reading of the pull request at `url`, with the reruns `sweep` kept for it carried forward. */
function unknownReading(sweep: Sweep, url: string): "unknown" {
  keepUnread(sweep, (kept) => kept === url);
  return "unknown";
}

/** Carries forward the reruns `sweep` kept for each pull request whose address `isOf` says so, and keeps the hand-offs it holds for pull requests it did not see: a read that failed is no sign that a case is gone. */
function keepUnread(sweep: Sweep, isOf: UrlPredicate): void {
  sweep.handOffs?.keepUnseen();
  keepTriesOf(sweep, isOf);
}

/** Carries forward the reruns `sweep` kept for each pull request whose address `isOf` says so: a read that failed does not say they are done with. */
function keepTriesOf(sweep: Sweep, isOf: UrlPredicate): void {
  const keptTries = Object.entries(sweep.kept ?? {});
  for (const [url, tries] of keptTries) if (isOf(url)) sweep.next.set(url, tries);
}

/**
 * The address of the pull request at `url` under the name the board reads `repository` by (its clone's origin), which a run recorded the pull request under before the repository was transferred (HEY-108). `url` itself when it
 * is no pull request address. PURE.
 */
export function configuredUrl(repository: string, url: string): string {
  const number = parsePull(url)?.number;
  return number === undefined ? url : `https://github.com/${repository}/pull/${number}`;
}

/** The feedback on the pull request at `url` through `codeHost`, leaving out what `self` wrote, or unknown when `self` or the feedback could not be read. */
async function feedbackOf(codeHost: CodeHost, url: string, self: string | null): Promise<PullFeedback | "unknown"> {
  if (self === null) return "unknown";
  return (await codeHost.readPullFeedback(url, self)) ?? "unknown";
}
