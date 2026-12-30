// @ts-check
/**
 * The new-ticket requests the board files for itself: the follow-up of a failed check (A11-302) and the ticket of a capability a check lacks (A11-361), in the places not kept for people.
 */

import type { CheckRecord, ChecksFile } from "../../after-merge/checks.ts";
import { decideFollowUp, followUpText } from "../../after-merge/checks.ts";
import { isFollowUpDecided } from "../../after-merge/follow-up.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../../after-merge/store.ts";
import { capabilityRequest, missingCapabilities, recordCapabilityRequest } from "../../after-merge/verify/capability.ts";
import { checkRunnersOf, isJournalUnread } from "../../after-merge/verify/journal-runners.ts";
import { PLACES_KEPT_FOR_PEOPLE } from "../../dependency-updates/request.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import { MAX_WRITER_RUNS } from "../../queue/queue-entries-and-outcomes.ts";
import { isTicketWriter } from "../../queue/writer-modes.ts";
import { queueWriter } from "../../queue-store/queue.ts";
import type { BoardRequest, CapabilityRequest } from "./board-requests.types.ts";
import { freshId } from "./check-run-records.ts";

/** Who asked, on a new-ticket request the board makes itself: it waits its turn as an agent's does, and is not taken for a person's. */
const BOARD_ASKS = "board";

/**
 * How many new-ticket requests are unfinished: the places the follow-ups share with the people's requests.
 * @param context the pool's context
 */
const unfinishedTicketRequests = (context: PoolContext): number => (context.store.get().writers ?? []).filter((run) => isTicketWriter(run) && run.phase !== "finished").length;

/**
 * Whether the board may queue a new-ticket request of its own without taking a place kept for people.
 * @param context the pool's context
 */
export const hasFreeTicketPlace = (context: PoolContext): boolean => unfinishedTicketRequests(context) < MAX_WRITER_RUNS - PLACES_KEPT_FOR_PEOPLE;

/**
 * File the follow-up of each failed check of the org's whose follow-up is undecided (A11-302): the board is the runner, so it decides, as a person did on the page. A follow-up is a quick ticket-writer request with the text a person's would have
 * (`followUpText`); the check records the request that was queued. A machine with no `tickets.writer` files none, and says so once; the check stays failed with its follow-up undecided on the ticket's Run detail.
 * @param context the pool's context
 * @param said the keys already reported this sweep, so each is logged once
 */
export function fileFollowUps(context: PoolContext, said: Set<string>): void {
  const path = afterMergeChecksPath(context.settings.stateDir);
  const failed = Object.values(loadChecks(path).checks).filter((check) => check.state === "failed" && !isFollowUpDecided(check) && (check.closedBy === "board" || check.closedBy === "agent"));
  for (const check of failed) {
    if (!hasFreeTicketPlace(context)) return;
    fileFollowUp(context, said, check);
  }
}

function fileFollowUp(context: PoolContext, said: Set<string>, check: CheckRecord): void {
  const { writer } = context.settings;
  if (writer === null) return sayAndMark(said, check.id, `${check.key}: its After-merge check ${check.id} failed, and this machine names no tickets.writer to file its follow-up`);
  const id = freshId(context, "f");
  const failure = queueBoardRequest(context, { id, writer, requestOf: () => followUpText(check) });
  if (failure !== null) return sayAndMark(said, `${check.id}:queue`, `${check.key}: the follow-up of ${check.id} could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => withFollowUp(file, check.id, id));
}

/**
 * Queue a quick ticket-writer request the board files for itself: why it could not be queued, or null when it was.
 * @param context the pool's context
 * @param request the run to queue
 * @param request.id its id
 * @param request.writer the ticket writer it is queued for
 * @param request.requestOf the request it is queued with, built once the board is updated
 * @param request.queueAfter how the tickets it files are queued; absent, they stay in the backlog
 */
export function queueBoardRequest(context: PoolContext, { id, writer, requestOf, queueAfter }: BoardRequest): string | null {
  const { now } = context;
  try {
    update(context, (queue) => queueWriter(queue, { id, request: requestOf(), mode: "quick", placement: "auto", form: {}, model: writer.model, effort: writer.effort, agent: BOARD_ASKS, ...(queueAfter !== undefined && { queueAfter }) }, now()));
    return null;
  } catch (error) {
    return messageOf(error);
  }
}

function withFollowUp(file: ChecksFile, id: string, writer: string): ChecksFile {
  const decided = decideFollowUp(file, id, writer);
  return decided.ok ? decided.file : file;
}

export function sayAndMark(said: Set<string>, key: string, message: string): void {
  sayOnce(said, key, message);
  said.add(key);
}

function sayOnce(said: Set<string>, key: string, message: string): void {
  if (!said.has(key)) log(message);
}

/**
 * File the one ticket of each capability a check could not run for (A11-361): a verifier run ended `cannot-run-here` naming what this host lacks, and no runner has it. The ticket is a quick ticket-writer request, filed once for the capability
 * however many checks need it; every check parked on it records the request, so the next sweep files nothing more. A machine with no `tickets.writer` files none, and says so once; the checks stay parked.
 * @param context the pool's context
 * @param said the keys already reported this sweep, so each is logged once
 */
export function fileCapabilityRequests(context: PoolContext, said: Set<string>): void {
  const path = afterMergeChecksPath(context.settings.stateDir);
  const missing = [...missingCapabilities(loadChecks(path), checkRunnersOf(context))].filter(([capability]) => !isJournalUnread(context, capability));
  for (const [capability, checks] of missing) {
    if (!hasFreeTicketPlace(context)) return;
    fileCapabilityRequest(context, said, { capability, checks });
  }
}

function fileCapabilityRequest(context: PoolContext, said: Set<string>, { capability, checks }: CapabilityRequest): void {
  const { writer } = context.settings;
  if (writer === null) return sayAndMark(said, capability, `${checks.map(({ id }) => id).join(", ")}: cannot run on this host for want of ${capability}, and this machine names no tickets.writer to file the ticket for it`);
  const id = freshId(context, "f");
  const failure = queueBoardRequest(context, { id, writer, requestOf: () => capabilityRequest(capability, checks) });
  if (failure !== null) return sayAndMark(said, `${capability}:queue`, `the ticket for the missing ${capability} could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => recordCapabilityRequest(file, capability, id));
}
