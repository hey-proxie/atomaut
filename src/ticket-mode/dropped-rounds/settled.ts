// @ts-check
/**
 * Which dropped `feedback` and `asked` rounds were settled before their merge (HEY-327), read from the merged pull request. A `decisions` round is never settled here. Every read that fails, and a host that cannot read a pull request in full,
 * keeps the item: an extra item is safer than a lost one.
 *
 * @module
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { PullRecord, PullRecordReview } from "../../plugins/contracts/code-host-pull-record.ts";
import { isNotice } from "../pull-reading/board-notices.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { readEach } from "../pool-settle/pool-reads.ts";
import { log } from "../pool/pool-state.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { accountNameOf, isWorkersAuthor } from "../reviewer-port/reviewer-port.ts";

type Ctx = Pick<PoolContext, "codeHost" | "feedbackIgnores" | "settings">;

type Round = Extract<RunEvent, { kind: "round" }>;

type Drop = Extract<RunEvent, { kind: "round-dropped" }>;

/** What the run log says of a dropped round: its cause, when it was queued, the first line of what was asked, and when the run last finished before it. */
type Dropped = Readonly<{ url: string; cause: "feedback" | "asked"; queuedAt: number; reason: string | null; finishedAt: number | null }>;

/** A dropped round with every pull request of it that merged or could not be read. */
type DroppedPulls = Omit<Dropped, "url"> & Readonly<{ urls: readonly string[] }>;

/** The pull request's newest review on its merged head that approves or requests changes, or undefined for none. */
type Verdict = PullRecordReview | undefined;

/** How the logged reason of a round opens when the watch queued it for comments and reviews. */
const NEW_FEEDBACK = "New review feedback on";

const RULINGS: ReadonlySet<string> = new Set(["APPROVED", "CHANGES_REQUESTED"]);

/** The `signals` of dropped rounds, as `runLog` has them, whose pull requests show the board of `ctx` that nothing is left to do. */
export async function settledSignals(ctx: Ctx, runLog: Readonly<Record<string, readonly RunEvent[]>>, signals: readonly BoardSignal[]): Promise<ReadonlySet<BoardSignal>> {
  const answers = await readEach(signals, async (signal) => {
    const settled = await attemptAsync(() => isSettled(ctx, runLog[signal.key ?? ""] ?? [], signal.target ?? ""));
    if (!settled.ok) log(errorLine(`dropped rounds: ${signal.target} stays listed, its pull request could not be judged: ${messageOf(settled.error)}`, { code: "signal-source-failed" }));
    return settled.ok && settled.value;
  });
  return new Set(signals.filter((_signal, at) => answers[at]));
}

/** Whether every pull request of the round that `events` dropped at `target` (`<url> <cause> <time>`) settled what it was to do, read with `ctx`. */
async function isSettled(ctx: Ctx, events: readonly RunEvent[], target: string): Promise<boolean> {
  const dropped = droppedOf(events, target);
  if (dropped === null) return false;
  const self = await ctx.codeHost.readOwnLogin();
  if (self === null) return false;
  for (const url of dropped.urls) {
    if (!(await isSettledOn(ctx, { ...dropped, url }, self))) return false;
  }
  return true;
}

/** The round the log `events` dropped at the time `target` names, or null when its cause is not settled here or the log does not hold it. */
function droppedOf(events: readonly RunEvent[], target: string): DroppedPulls | null {
  const [url, cause, droppedAt] = target.split(" ");
  if (cause !== "feedback" && cause !== "asked") return null;
  const at = events.findIndex((event) => event.kind === "round-dropped" && event.at === Date.parse(droppedAt ?? ""));
  const drop = events[at];
  return drop?.kind === "round-dropped" ? queuedRound(events.slice(0, at), drop, { url, cause }) : null;
}

/** The newest round of the cause `named` gives that `before` queued, with what `drop` and the log say of it, or null when `before` holds none. */
function queuedRound(before: readonly RunEvent[], drop: Drop, named: Readonly<{ url: string; cause: Dropped["cause"] }>): DroppedPulls | null {
  const queuedIndex = before.findLastIndex((event) => event.kind === "round" && event.cause === named.cause);
  const round = before[queuedIndex] as (Round & { at: number }) | undefined;
  if (round === undefined) return null;
  const finishedAt = before.slice(0, queuedIndex).findLast((event) => event.kind === "finished")?.at ?? null;
  const reason = drop.cause === null ? round.reason : drop.reason;
  return { urls: pullsToJudge(before, [...(drop.merged ?? []), ...(drop.unread ?? [])], named.url), cause: named.cause, queuedAt: round.at, reason, finishedAt };
}

/** The pull request at `url` that the signal names and every other one of the dropped round to judge: those in `named` by the drop as merged or unread, and those `before` saw merge since the last round was queued. */
function pullsToJudge(before: readonly RunEvent[], named: readonly string[], url: string): readonly string[] {
  const queued = before.findLastIndex((event) => event.kind === "round");
  const seen = before.slice(queued + 1).flatMap((event) => (event.kind === "merged" ? [event.url] : []));
  return [...new Set([url, ...named, ...seen])];
}

/** Whether the merged pull request of `dropped`, read with `ctx` as the account `self`, has no comment left open, and was approved after what was asked or was asked for by a notice alone. */
async function isSettledOn(ctx: Ctx, dropped: Dropped, self: string): Promise<boolean> {
  const record = await ctx.codeHost.readPullRecord?.(dropped.url);
  const read = await readFeedbackOf(ctx, dropped.url, self);
  if (!record || read === null || record.state !== "merged") return false;
  const isOwn = ownAccounts(self, ctx.feedbackIgnores);
  if (record.inlineComments.some(({ resolved, body, author }) => !resolved && !isNotice(body) && !isOwn(author))) return false;
  const verdict = verdictOnHead(record, self);
  return isApprovedAfter(verdict, askedAt(dropped, read.feedbackAt)) || isOnlyNotice(dropped, verdict, read.feedbackAt);
}

/** Whether a login is the board's own (`self`), one of the `reviewers` or the workers' App's, however GitHub spells an App's. */
function ownAccounts(self: string, reviewers: readonly string[]): (login: string) => boolean {
  const own = new Set([self, ...reviewers].map(accountNameOf));
  return (login) => own.has(accountNameOf(login)) || isWorkersAuthor(login);
}

/** The newest review on the head of `record` that rules on it, by any account but `self`. */
function verdictOnHead(record: PullRecord, self: string): Verdict {
  return record.reviews.filter((review) => review.commit === record.head && RULINGS.has(review.state) && accountNameOf(review.author) !== accountNameOf(self))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
}

/** When what the round was to do was asked: the newest feedback at `feedbackAt`, and for an `asked` round, or one with none left, by `cause`, no earlier than it was queued at `queuedAt`. */
function askedAt({ cause, queuedAt }: Dropped, feedbackAt: number | null): number {
  return cause === "feedback" && feedbackAt !== null ? feedbackAt : Math.max(feedbackAt ?? 0, queuedAt);
}

const isApprovedAfter = (verdict: Verdict, asked: number): boolean => verdict?.state === "APPROVED" && Date.parse(verdict.at) > asked;

/**
 * Whether the watch queued the round for feedback that turns out to be a notice, by its `cause` and logged `reason`: the `verdict` requests no changes, and no feedback (`feedbackAt`) is left that the run had not already seen when it last
 * finished (`finishedAt`).
 */
function isOnlyNotice({ cause, reason, finishedAt }: Dropped, verdict: Verdict, feedbackAt: number | null): boolean {
  if (cause !== "feedback" || !reason?.startsWith(NEW_FEEDBACK) || verdict?.state === "CHANGES_REQUESTED") return false;
  return feedbackAt === null || (finishedAt !== null && feedbackAt <= finishedAt);
}
