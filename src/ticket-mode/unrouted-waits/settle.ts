// @ts-check
import { dirname } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { mergesIn } from "../after-merge/due/installed.ts";
import { loadState as loadDependencyState } from "../dependency-updates/filed.ts";
import type { TicketRequest } from "../dependency-updates/request.types.ts";
import { GONE, postOnTicket } from "../missing-tickets/post.ts";
import { missingTicketsPath } from "../missing-tickets/record.ts";
import { KIND_WORDS, UNROUTED_WAIT_SIGNAL, type WaitKind } from "./detect.ts";
import type { FiringWait } from "./detect.types.ts";
import { caseComment, waitTicketRequest } from "./request.ts";
import type { CaseCommentInput, CommentingSweep, KindTicket, PullsLister, PullsRead, RequestForInput, Settling, TicketRead } from "./settle.types.ts";
import { loadWaitsState, saveWaitsState } from "./state.ts";
import type { KindRecord } from "./state.types.ts";
import type { KindSettler, WaitSweepDependencies } from "./sweep.types.ts";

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
 * @param error the error thrown, of any kind
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0] ?? "";

/** The `cases` no closed ticket of their kind was told of, by the kind's `record`: the only ones the generation it owes may name. PURE. */
const untoldOf = (record: KindRecord, cases: readonly FiringWait[]): readonly FiringWait[] => cases.filter(({ id }) => !(record.told ?? []).includes(id));

/**
 * The settler of a kind: `settleKind(kind, cases)`. The record is written over the file as it is now, so a request built after the tick that made it has ended changes nothing else. A request records the cases its text names when it is built, and a new generation is not told of the cases the closed one was told of. A case that fires after a ticket closes by a merge the board does not run yet is not a recurrence (see `heldBy`). A comment that fails is not recorded, so the next tick posts it.
 *
 * @param settling what settling a kind needs
 * @param settling.dependencies the sweep's dependencies
 * @param settling.ask where the requests due are put
 * @param settling.sayOnce how a line is said once
 */
export function kindSettler(settling: Settling): KindSettler {
  return (kind, cases) => settleKind(settling, kind, cases);
}

async function settleKind(settling: Settling, kind: WaitKind, cases: readonly FiringWait[]): Promise<void> {
  const record = recordOf(settling.dependencies, kind);
  const entry = loadDependencyState(settling.dependencies.dependencyPath).tickets[waitKey(kind, record.generation)];
  if (entry === undefined || entry.state === "failed") {
    const owed = untoldOf(record, cases);
    if (owed.length > 0) settling.ask(requestFor({ dependencies: settling.dependencies, kind, generation: record.generation, cases: owed, told: record.told }));
  } else if (entry.state === "filed") {
    await settleFiled(settling, { kind, record, ticket: entry.ticket, cases });
  }
}

async function settleFiled(settling: Settling, commandArguments: KindTicket): Promise<void> {
  const read = await readFiledTicket(settling, commandArguments);
  if (read === null) return;
  if (isOver(read.ticket)) {
    await recurAfter(settling, commandArguments);
  } else {
    await commentNew(settling, commandArguments);
  }
}

async function readFiledTicket({ dependencies }: Settling, { kind, ticket }: KindTicket): Promise<TicketRead | null> {
  const key = `unrouted-filed ${ticket}`;
  try {
    return await answeredTicket(dependencies, ticket, key);
  } catch (error) {
    dependencies.reads.missed({ key, service: "linear", words: `${UNROUTED_WAIT_SIGNAL}: ${ticket} cannot be read (${firstLine(error)}), so ${KIND_WORDS[kind]} is neither filed nor commented on until the next tick`, undone: "tickets for unrouted waits are neither filed nor commented on" });
    return null;
  }
}

/** The tracker's ticket, with the read counted under `key` told as answered. The sweep's `dependencies` read the `ticket`. */
async function answeredTicket(dependencies: Settling["dependencies"], ticket: string, key: string): Promise<TicketRead> {
  const read = { ticket: await dependencies.source.read(ticket) };
  dependencies.reads.answered(key);
  return read;
}

async function recurAfter(settling: Settling, commandArguments: KindTicket): Promise<void> {
  const fresh = commandArguments.cases.filter(({ id }) => !commandArguments.record.reported.includes(id));
  if (fresh.length === 0) {
    settling.sayOnce(`${UNROUTED_WAIT_SIGNAL}: ${commandArguments.ticket} is closed and was told of every case of ${KIND_WORDS[commandArguments.kind]} that fires now (${commandArguments.cases.map(({ id }) => id).join(", ")}), so no new ticket is filed for them`);
    return;
  }
  const held = await heldBy(settling.dependencies, commandArguments.ticket);
  if (held === null) await openGeneration(settling, commandArguments, fresh);
  else settling.sayOnce(`${UNROUTED_WAIT_SIGNAL}: ${held}, so no new ticket is filed for ${fresh.map(({ id }) => id).join(", ")} of ${KIND_WORDS[commandArguments.kind]}`);
}

async function openGeneration(settling: Settling, commandArguments: KindTicket, fresh: readonly FiringWait[]): Promise<void> {
  const next = commandArguments.record.generation + 1;
  await setRecord(settling.dependencies, commandArguments.kind, { generation: next, reported: commandArguments.record.reported, told: commandArguments.record.reported });
  settling.ask(requestFor({ dependencies: settling.dependencies, kind: commandArguments.kind, generation: next, cases: fresh, told: commandArguments.record.reported }));
}

async function commentNew({ dependencies, dependencies: { source }, sayOnce }: Settling, { kind, record, ticket, cases }: KindTicket): Promise<void> {
  const fresh = cases.filter(({ id }) => !record.reported.includes(id));
  if (fresh.length === 0) return;
  if (!hasFeatures(source, "comment")) {
    sayOnce(`${UNROUTED_WAIT_SIGNAL}: this tracker cannot post a comment, so ${ticket} is not told of ${fresh.length} new case(s) of ${KIND_WORDS[kind]}`);
    return;
  }
  const posted = await postCaseComment({ ...dependencies, source }, { kind, ticket, fresh });
  if (posted === null) return;
  await setRecord(dependencies, kind, { ...record, reported: [...record.reported, ...fresh.map(({ id }) => id)] });
  if (posted !== GONE) dependencies.log(`${UNROUTED_WAIT_SIGNAL}: told ${ticket} of ${fresh.length} new case(s) of ${KIND_WORDS[kind]}`);
}

async function postCaseComment(dependencies: CommentingSweep, commandArguments: CaseCommentInput): Promise<Awaited<ReturnType<typeof postOnTicket>> | null> {
  try {
    const guard = { path: missingTicketsPath(dirname(dependencies.statePath)), now: dependencies.now, log: dependencies.log };
    return await postOnTicket(guard, commandArguments.ticket, () => dependencies.source.comment(commandArguments.ticket, caseComment(commandArguments.kind, commandArguments.fresh, dependencies.now())));
  } catch (error) {
    dependencies.log(`${UNROUTED_WAIT_SIGNAL}: the comment on ${commandArguments.ticket} was not posted (${firstLine(error)}), so the next tick posts it again`);
    return null;
  }
}

function requestFor({ dependencies, kind, generation, cases, told = [] }: RequestForInput): TicketRequest {
  return waitTicketRequest(waitKey(kind, generation), kind, {
    cases, now: dependencies.now,
    asked: (ids) => {
      if (recordOf(dependencies, kind).generation === generation) void setRecord(dependencies, kind, { generation, reported: [...told, ...ids], told });
    },
  });
}

function recordOf(dependencies: WaitSweepDependencies, kind: WaitKind): KindRecord {
  return loadWaitsState(dependencies.statePath).kinds[kind] ?? { generation: 1, reported: [] };
}

function setRecord(dependencies: WaitSweepDependencies, kind: WaitKind, record: KindRecord): Promise<void> {
  const current = loadWaitsState(dependencies.statePath);
  return saveWaitsState(dependencies.statePath, { ...current, kinds: { ...current.kinds, [kind]: record } });
}

/**
 * The commit that merged the pull request at `url`, as the run log of ticket `key` records it.
 *
 * @param dependencies the sweep's dependencies, whose run log is read
 * @param key the ticket's key
 * @param url the pull request's address
 */
const mergeCommitOf = (dependencies: WaitSweepDependencies, key: string, url: string): string | undefined => mergesIn(dependencies.store.get().runLog?.[key]).find((merge) => merge.url === url)?.commit;

/**
 * Why a recurrence after `closed` is held, or null when it is not (A11-516). A ticket closes when its pull request merges, before the board runs the fix: a case in that gap is the cause the fix ended, not a
 * recurrence. Held while a merged pull request of the board's own repository is not in the version the board runs, and while that cannot be told, which is a stated unknown and files nothing this tick. A
 * ticket with no merged pull request of the board's (closed by hand, canceled, a duplicate), or on a tracker that cannot list its pull requests, holds nothing.
 *
 * @param dependencies the sweep's dependencies, with the tracker that lists the ticket's pull requests
 * @param closed the key of the ticket that is over
 */
async function heldBy(dependencies: WaitSweepDependencies, closed: string): Promise<string | null> {
  const { source } = dependencies;
  if (!hasFeatures(source, "pullStates")) return null;
  const read = await pullsOf(source, closed);
  if ("why" in read) return cannotTell(closed, read.why);
  const merged = Object.keys(read.pulls).filter((each) => read.pulls[each] === "merged").toSorted(compareCodeUnits);
  for (const url of merged) {
    const held = await fixHoldOf(dependencies, closed, url);
    if (held !== null) return held;
  }
  return null;
}

async function pullsOf(source: PullsLister, closed: string): Promise<PullsRead> {
  try {
    const states = await source.pullStates([closed]);
    return { pulls: states.get(closed) ?? {} };
  } catch (error) {
    return { why: `its pull requests cannot be read: ${firstLine(error)}` };
  }
}

async function fixHoldOf(dependencies: WaitSweepDependencies, closed: string, url: string): Promise<string | null> {
  const running = await dependencies.fixRunning(url, { key: closed, commit: mergeCommitOf(dependencies, closed, url) });
  if (typeof running === "object") return cannotTell(closed, running.unknown);
  return running === "not-running" ? `${closed} is closed by ${url}, which the version the board runs does not contain yet` : null;
}

function cannotTell(closed: string, why: string): string {
  return `whether the board runs ${closed}'s fix cannot be told (${why}), and until it can`;
}
