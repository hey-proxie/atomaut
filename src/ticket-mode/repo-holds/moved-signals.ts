// @ts-check
/**
 * The repo-moves source of the board's signals (HEY-138): one `needs-you` item for each queued run the board holds because its repository moved, or because the board cannot push to it (HEY-392, `access-verdict.ts`).
 *
 * A run whose ticket is already filed elsewhere and not closed here stays listed even once its hold is released: it would otherwise start, on work that has a ticket on the other board.
 *
 * So does a ticket with no queued run whose move did not finish (HEY-318), from the record of moves: it is open here and could be queued, while its copy is worked on the other board.
 *
 * A HELD RUN WAS SILENT. Its card said why it stayed queued (`queue-view.ts`), but `needs_attention` listed nothing, so four tickets of the moved atomaut sat queued until a person happened to look. Each such run is now one item
 * that names the call that moves it. The source replaces its whole list each pass, so a run is listed once, and no more when its hold is released or it leaves the queue.
 */
import { loadSignals, setSignals, type BoardSignal } from "../board-signals/store.ts";
import { isCheckedRunSignal } from "../checked-runs/detect.ts";
import { readConnections } from "../remote-access/connections.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { heldRepositoryOf, holdWords } from "./holds.ts";
import { accessVerdict, unpushableOf } from "./access-verdict.ts";
import type { Told, VerdictFacts } from "./access-verdict.types.ts";
import { openPullsOf } from "./away-moves-found.ts";
import { unconfirmedMoves } from "./unconfirmed-moves.ts";
import { moveRecords } from "./move-record.ts";
import { withoutSettled } from "../pool-settle/pool-settled-drop.ts";
import { type MovedRepo as MovedRepository, movedRunOf, owningConnection, startedWorkOf } from "./owning-board.ts";

/** What the act of a held run depends on: the ticket already filed elsewhere, the work a move would lose, where the repository went, and the connection that owns it. */
type ActFacts = Readonly<{ refiled: Entry["refiled"]; work: string | undefined; movedTo: string; owner: string | undefined }>;

/**
 * Write the repo-moves signals of `ctx`'s board, when they differ from the last pass's. A listed run whose ticket is Done, Canceled or a duplicate is taken off the queue first (HEY-211): its hold never lets it start, so
 * the start's settled check (`withoutSettled`, HEY-158) never reaches it, and its item would outlive its ticket.
 *
 * @param context the board
 * @param read the connections file as read, the real one unless a test replaces it
 */
export async function syncRepoMoves(context: PoolContext, read: typeof readConnections = readConnections): Promise<void> {
  const { stateDir } = context.settings;
  const before = context.store.get();
  await withoutSettled(context, before.entries.filter((entry) => isListed(entry, before)));
  let connections: ReturnType<typeof readConnections> | undefined;
  const facts = { get read() { return (connections ??= read()); }, unconfirmed: unconfirmedMoves(stateDir), openPulls: (key: string) => openPullsOf(context.store, key) };
  const held = movedSignals(context.store.get(), (movedTo) => owningConnection(movedTo, facts.read)?.name, facts);
  const last = loadSignals(stateDir).filter(isOwnSignal);
  const signals = [...held, ...recordedSignals(context, { held, last })];
  if (JSON.stringify(last) !== JSON.stringify(signals)) setSignals(stateDir, "repo-moves", signals);
}

/**
 * The items of the unfinished moves no run's item covers. Each keeps the time it was first listed, so a pass that changes nothing writes nothing.
 *
 * @param context the board
 * @param listed the items of the queued runs, and those of the last pass
 */
function recordedSignals(context: PoolContext, listed: Readonly<{ held: readonly BoardSignal[]; last: readonly BoardSignal[] }>): BoardSignal[] {
  const covered = new Set(listed.held.map(({ key }) => key));
  return moveRecords(context.settings.stateDir).filter(([key]) => !covered.has(key)).map(([key, refiled]) => {
    const since = listed.last.find((signal) => signal.key === key)?.since ?? context.now();
    return { kind: "needs-you", key, target: key, since, reason: `${key} is filed as ${refiled.key} on ${refiled.board} and is not closed here`,
      act: actOf(key, { refiled, work: undefined, movedTo: refiled.movedTo, owner: undefined }) };
  });
}

/** Whether `signal` is one this source wrote: a `needs-you`, and not a `checked` run's item, which is one too, under another source. PURE. */
const isOwnSignal = (signal: BoardSignal): boolean => signal.kind === "needs-you" && !isCheckedRunSignal(signal);

/**
 * Whether `entry` is a queued run `movedSignals` lists: one a repository holds, or one filed elsewhere and not closed here. PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
const isListed = (entry: Entry, queue: Pick<Queue, "repoHolds">): boolean =>
  entry.phase === "queued" && (heldRepositoryOf(entry, queue) !== undefined || entry.refiled !== undefined);

/**
 * The signals of the queue's held runs. PURE.
 *
 * @param queue the runs and the holds
 * @param owning the name of the connection that owns a repository, or undefined when none does
 * @param facts what says why a run the board cannot push for is not moved; without it such a run is listed only as moved
 */
export function movedSignals(queue: Pick<Queue, "entries" | "repoHolds" | "repoMoves">, owning: (movedTo: string) => string | undefined, facts?: VerdictFacts): BoardSignal[] {
  return queue.entries.flatMap((entry) => {
    const unpushable = facts === undefined || entry.refiled !== undefined ? [] : unpushableOf(entry, queue);
    if (facts !== undefined && unpushable.length > 0) return [accessSignal(entry, queue, { held: unpushable, facts })];
    const moved = movedRunOf(entry, queue);
    if (moved !== undefined) return [signalOf(entry, moved, owning(moved.movedTo))];
    return entry.phase === "queued" && entry.refiled !== undefined ? [unfinishedSignal(entry, entry.refiled)] : [];
  });
}

/**
 * The item of a run the board cannot push for: what the board does next, or what a person does.
 *
 * @param entry the queued run
 * @param queue the queue holding the repositories
 * @param told the repositories it cannot push to, and what the judgement rests on
 */
function accessSignal(entry: Entry, queue: Pick<Queue, "repoHolds" | "repoMoves">, told: Told): BoardSignal {
  const { key } = entry.ticket;
  const { held: [first] } = told;
  const verdict = accessVerdict(entry, queue, told);
  const act = "move" in verdict ? `the board files it on ${verdict.move.owner} once it has read the refusal and the pull requests naming it; move_ticket(key: "${key}", repo: "${verdict.move.name}", confirm: true) does it now` : verdict.act;
  return { kind: "needs-you", key, target: key, since: first.hold.since, reason: holdWords(first.repo, first.hold), act };
}

/**
 * The item of a run filed elsewhere and not closed here, whose hold is gone.
 *
 * @param entry the queued run
 * @param refiled the ticket it was filed as
 */
function unfinishedSignal(entry: Entry, refiled: NonNullable<Entry["refiled"]>): BoardSignal {
  const { key } = entry.ticket;
  const { movedTo } = refiled;
  return { kind: "needs-you", key, target: key, since: entry.queuedAt, reason: `${key} is filed as ${refiled.key} on ${refiled.board} and is still queued here`,
    act: actOf(key, { refiled, work: undefined, movedTo, owner: undefined }) };
}

/**
 * The item of one held run.
 *
 * @param entry the queued run
 * @param moved its repository and where it went
 * @param owner the connection that owns that repository, if one does
 */
function signalOf(entry: Entry, moved: MovedRepository, owner: string | undefined): BoardSignal {
  const { key } = entry.ticket;
  const facts = { refiled: entry.refiled, work: startedWorkOf(entry), movedTo: moved.movedTo, owner };
  return { kind: "needs-you", key, target: key, since: moved.hold.since, reason: holdWords(moved.repo, moved.hold), act: actOf(key, facts) };
}

/**
 * What acts on a held run: the move, which finishes one already filed elsewhere, or first the connection the move needs; by hand for a run whose work a move would lose. PURE.
 *
 * @param key the run's ticket key
 * @param facts what the act depends on
 */
function actOf(key: string, facts: ActFacts): string {
  const { refiled, work, movedTo, owner } = facts;
  const call = `move_ticket(key: "${key}", confirm: true)`;
  if (refiled !== undefined) return `${call} finishes the move: it is already filed as ${refiled.key} on ${refiled.board}, and is not filed again`;
  if (work !== undefined) return `move_ticket refuses this run, which has ${work}: finish or close that by hand, then file the ticket on the board that owns ${movedTo}, cancel it here and remove it`;
  if (owner !== undefined) return `${call} files it on ${owner}, cancels it here and removes it from the queue`;
  return `add "${movedTo}" to the repos of the connection of the board that owns it in connections.json, then ${call}; or file it there by hand, cancel it here and remove it`;
}
