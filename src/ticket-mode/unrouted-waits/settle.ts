// @ts-check
import { dirname } from "node:path";
import { GONE, postOnTicket } from "../missing-tickets/post.ts";
import { missingTicketsPath } from "../missing-tickets/record.ts";
import { loadState as loadDependencyState } from "../dependency-updates/filed.ts";
import type { TicketRequest } from "../dependency-updates/request.ts";
import type { Ticket } from "../source.ts";
import { KIND_WORDS, UNROUTED_WAIT_SIGNAL, type FiringWait, type WaitKind } from "./detect.ts";
import { caseComment, waitTicketRequest } from "./request.ts";
import { loadWaitsState, saveWaitsState, type KindRecord } from "./state.ts";
import type { WaitSweepDeps } from "./sweep.ts";
import { mergesIn } from "../after-merge/installed.ts";

/**
 * The key a kind's ticket is recorded under in the dependency sweep's file, for its generation.
 *
 * @param kind the kind of wait
 * @param generation the generation of the kind's ticket
 */
export const waitKey = (kind: WaitKind, generation: number): string => `unrouted-wait:${kind}:${generation}`;

/** The state types a tracker names for a ticket that is over. */
const OVER = new Set(["completed", "canceled"]);

/**
 * Whether a read ticket is over: gone from the tracker, or in a completed or canceled state.
 *
 * @param ticket the ticket as the tracker read it, or null when it is gone
 */
const isOver = (ticket: Ticket | null): boolean => ticket === null || OVER.has(ticket.statusType ?? "");

/**
 * The first line of an error's message, for a log line.
 *
 * @param err the error thrown, of any kind
 */
export const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0] ?? "";

/** The `cases` no closed ticket of their kind was told of, by the kind's `record`: the only ones the generation it owes may name. PURE. */
const untoldOf = (record: KindRecord, cases: readonly FiringWait[]): readonly FiringWait[] => cases.filter(({ id }) => !(record.told ?? []).includes(id));

/** What settling a kind needs: the sweep's dependencies, where it puts the requests due, and how it says a line once. */
export type Settling = Readonly<{ deps: WaitSweepDeps; ask: (request: TicketRequest) => void; sayOnce: (line: string) => void }>;

/**
 * The settler of a kind: `settleKind(kind, cases)`. The record is written over the file as it is now, so a request built after the tick that made it has ended changes nothing else. A request records the cases its text names when it is built, and a new generation is not told of the cases the closed one was told of. A case that fires after a ticket closes by a merge the board does not run yet is not a recurrence (see `heldBy`). A comment that fails is not recorded, so the next tick posts it.
 *
 * @param settling what settling a kind needs
 * @param settling.deps the sweep's dependencies
 * @param settling.ask where the requests due are put
 * @param settling.sayOnce how a line is said once
 */
export function kindSettler({ deps, ask, sayOnce }: Settling): (kind: WaitKind, cases: readonly FiringWait[]) => Promise<void> {
  const recordOf = (kind: WaitKind): KindRecord => loadWaitsState(deps.statePath).kinds[kind] ?? { generation: 1, reported: [] };

  const setRecord = (kind: WaitKind, record: KindRecord): void => {
    const current = loadWaitsState(deps.statePath);
    saveWaitsState(deps.statePath, { ...current, kinds: { ...current.kinds, [kind]: record } });
  };

  const requestFor = (kind: WaitKind, generation: number, cases: readonly FiringWait[], told: readonly string[] = []): TicketRequest =>
    waitTicketRequest(waitKey(kind, generation), kind, cases, deps.now, (ids) => { if (recordOf(kind).generation === generation) setRecord(kind, { generation, reported: [...told, ...ids], told }); });

  async function settleKind(kind: WaitKind, cases: readonly FiringWait[]): Promise<void> {
    const record = recordOf(kind);
    const entry = loadDependencyState(deps.dependencyPath).tickets[waitKey(kind, record.generation)];
    if (entry === undefined || entry.state === "failed") {
      const owed = untoldOf(record, cases);
      if (owed.length > 0) ask(requestFor(kind, record.generation, owed, record.told));
    } else if (entry.state === "filed") {
      let ticket: Ticket | null;
      try {
        ticket = await deps.source.read(entry.ticket);
      } catch (err) {
        sayOnce(`${UNROUTED_WAIT_SIGNAL}: ${entry.ticket} cannot be read (${firstLine(err)}), so ${KIND_WORDS[kind]} is neither filed nor commented on until the next tick`);
        return;
      }
      if (isOver(ticket)) {
        await recurAfter(kind, record, entry.ticket, cases);
      } else {
        await commentNew(kind, record, entry.ticket, cases);
      }
    }
  }

  async function recurAfter(kind: WaitKind, record: KindRecord, closed: string, cases: readonly FiringWait[]): Promise<void> {
    const fresh = cases.filter(({ id }) => !record.reported.includes(id));
    if (fresh.length === 0) {
      sayOnce(`${UNROUTED_WAIT_SIGNAL}: ${closed} is closed and was told of every case of ${KIND_WORDS[kind]} that fires now (${cases.map(({ id }) => id).join(", ")}), so no new ticket is filed for them`);
      return;
    }
    const held = await heldBy(deps, closed);
    if (held !== null) {
      sayOnce(`${UNROUTED_WAIT_SIGNAL}: ${held}, so no new ticket is filed for ${fresh.map(({ id }) => id).join(", ")} of ${KIND_WORDS[kind]}`);
      return;
    }
    const next = record.generation + 1;
    setRecord(kind, { generation: next, reported: record.reported, told: record.reported });
    ask(requestFor(kind, next, fresh, record.reported));
  }

  async function commentNew(kind: WaitKind, record: KindRecord, ticket: string, cases: readonly FiringWait[]): Promise<void> {
    const fresh = cases.filter(({ id }) => !record.reported.includes(id));
    if (fresh.length === 0) return;
    if (deps.source.comment === undefined) {
      sayOnce(`${UNROUTED_WAIT_SIGNAL}: this tracker cannot post a comment, so ${ticket} is not told of ${fresh.length} new case(s) of ${KIND_WORDS[kind]}`);
      return;
    }
    let posted: Awaited<ReturnType<typeof postOnTicket>>;
    try {
      const guard = { path: missingTicketsPath(dirname(deps.statePath)), now: deps.now, log: deps.log };
      posted = await postOnTicket(guard, ticket, () => deps.source.comment!(ticket, caseComment(kind, fresh, deps.now())));
    } catch (err) {
      deps.log(`${UNROUTED_WAIT_SIGNAL}: the comment on ${ticket} was not posted (${firstLine(err)}), so the next tick posts it again`);
      return;
    }
    setRecord(kind, { ...record, reported: [...record.reported, ...fresh.map(({ id }) => id)] });
    if (posted !== GONE) deps.log(`${UNROUTED_WAIT_SIGNAL}: told ${ticket} of ${fresh.length} new case(s) of ${KIND_WORDS[kind]}`);
  }


  return settleKind;
}

/**
 * The commit that merged the pull request at `url`, as the run log of ticket `key` records it.
 *
 * @param deps the sweep's dependencies, whose run log is read
 * @param key the ticket's key
 * @param url the pull request's address
 */
const mergeCommitOf = (deps: WaitSweepDeps, key: string, url: string): string | undefined => mergesIn(deps.store.get().runLog?.[key]).find((merge) => merge.url === url)?.commit;

/**
 * Why a recurrence after `closed` is held, or null when it is not (A11-516). A ticket closes when its pull request merges, before the board runs the fix: a case in that gap is the cause the fix ended, not a
 * recurrence. Held while a merged pull request of the board's own repository is not in the version the board runs, and while that cannot be told, which is a stated unknown and files nothing this tick. A
 * ticket with no merged pull request of the board's (closed by hand, canceled, a duplicate), or on a tracker that cannot list its pull requests, holds nothing.
 *
 * @param deps the sweep's dependencies, with the tracker that lists the ticket's pull requests
 * @param closed the key of the ticket that is over
 */
async function heldBy(deps: WaitSweepDeps, closed: string): Promise<string | null> {
  const cannotTell = (why: string): string => `whether the board runs ${closed}'s fix cannot be told (${why}), and until it can`;
  if (deps.source.pullStates === undefined) return null;
  let pulls: Readonly<Record<string, string>>;
  try {
    pulls = (await deps.source.pullStates([closed])).get(closed) ?? {};
  } catch (err) {
    return cannotTell(`its pull requests cannot be read: ${firstLine(err)}`);
  }
  for (const url of Object.keys(pulls).filter((each) => pulls[each] === "merged").sort()) {
    const running = await deps.fixRunning(url, { key: closed, commit: mergeCommitOf(deps, closed, url) });
    if (typeof running === "object") return cannotTell(running.unknown);
    if (running === "not-running") return `${closed} is closed by ${url}, which the version the board runs does not contain yet`;
  }
  return null;
}
