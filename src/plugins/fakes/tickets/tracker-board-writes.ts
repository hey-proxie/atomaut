// @ts-check
/**
 * The fake's writes that the board makes to a ticket it works: plans, state moves, completion, comments, text and claims.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

import type { TicketSource } from "../../contracts/tracker.types.ts";
import type { AutomaticCompletionUndo, StateMove } from "../../contracts/tracker-records.types.ts";
import type { TicketClaim, UndoRecord } from "./tracker-board-writes.types.ts";
import { completedBy, EPOCH, heldOf, isOpen, withStatus } from "./tracker-held.ts";
import type { Tickets } from "./tracker-held.types.ts";
import type { BoardComment } from "./tracker-reads.types.ts";

/**
 * The writes: what the board does to a ticket. Each is idempotent where the contract says so.
 * @param held the tickets the fake holds
 * @param comments the comments the board posted
 * @param claimed the claims the fake wrote
 */
export function writesOf(held: Tickets, comments: BoardComment[], claimed: TicketClaim[]): Required<Pick<TicketSource, "attachPlan" | "detachPlan" | "moveToWorkingState" | "restoreState" | "undoAutomaticCompletion" | "addBlockers" | "complete" | "comment" | "updateTicketText" | "claim">> {
  return {
    ...attachPlanOf(held),
    ...detachPlanAndBlockersOf(held),
    ...workingStateMoveOf(held),
    ...restoreStateOf(held),
    ...completionUndoOf(held, comments),
    ...completionOf(held, comments),
    ...commentAndTextOf(held, comments),
    ...claimOf(held, claimed),
  };
}

function attachPlanOf(held: Tickets): Required<Pick<TicketSource, "attachPlan">> {
  return {
    async attachPlan(key, files, state) {
      const entry = heldOf(held, key);
      const attached = files.map((file) => ({ name: basename(file), text: existsSync(file) ? readFileSync(file, "utf8") : "" }));
      entry.files = [...entry.files.filter(({ name }) => attached.every((file) => file.name !== name)), ...attached];
      if (state !== null && entry.statusType === "unstarted") Object.assign(entry, withStatus(entry, state, "started"));
      return null;
    },
  };
}

function detachPlanAndBlockersOf(held: Tickets): Required<Pick<TicketSource, "detachPlan" | "addBlockers">> {
  return {
    async detachPlan(key, titles) {
      const entry = heldOf(held, key);
      entry.files = entry.files.filter(({ name }) => !titles.includes(name) && !titles.includes(basename(name)));
    },
    async addBlockers(key, blockerKeys) {
      const entry = heldOf(held, key);
      for (const blocker of blockerKeys) if (!entry.blockedBy.includes(blocker)) entry.blockedBy.push(blocker);
    },
  };
}

function workingStateMoveOf(held: Tickets): Required<Pick<TicketSource, "moveToWorkingState">> {
  return {
    async moveToWorkingState(key, state) {
      const entry = heldOf(held, key);
      if (entry.statusType !== "unstarted") return { moved: null, note: null };
      const moved: StateMove = { from: entry.ticket.status, to: state };
      Object.assign(entry, withStatus(entry, state, "started"));
      return { moved, note: null };
    },
  };
}

function restoreStateOf(held: Tickets): Required<Pick<TicketSource, "restoreState">> {
  return {
    async restoreState(key, move) {
      const entry = heldOf(held, key);
      if (entry.ticket.status === move.to) Object.assign(entry, withStatus(entry, move.from, "unstarted"));
      return null;
    },
  };
}

function completionUndoOf(held: Tickets, comments: BoardComment[]): Required<Pick<TicketSource, "undoAutomaticCompletion">> {
  return {
    async undoAutomaticCompletion(key, comment) {
      return undoCompletion(held, { key, comment, comments });
    },
  };
}

function undoCompletion(held: Tickets, { key, comment, comments }: UndoRecord): AutomaticCompletionUndo {
  const entry = heldOf(held, key);
  if (entry.statusType !== "completed") return { reopened: null, by: "none", note: null };
  const { completion } = entry;
  if (completion === undefined) return { reopened: null, by: "unknown", note: `the fake has no record of who completed ${key}` };
  if (completion.by === "person") return { reopened: null, by: "person", note: null };
  const reopened: StateMove = { from: completion.from, to: entry.ticket.status };
  Object.assign(entry, withStatus(entry, completion.from, completion.fromType));
  delete entry.completion;
  comments.push({ key, text: comment });
  return { reopened, by: "integration", note: null };
}

function completionOf(held: Tickets, comments: BoardComment[]): Required<Pick<TicketSource, "complete">> {
  return {
    async complete(key, comment) {
      const entry = heldOf(held, key);
      if (!isOpen(entry)) return null;
      comments.push({ key, text: comment });
      Object.assign(entry, completedBy(entry, "person"));
      return null;
    },
  };
}

function commentAndTextOf(held: Tickets, comments: BoardComment[]): Required<Pick<TicketSource, "comment" | "updateTicketText">> {
  return {
    async comment(key, body) {
      heldOf(held, key);
      comments.push({ key, text: body });
    },
    async updateTicketText(key, text) {
      const entry = heldOf(held, key);
      entry.ticket = { ...entry.ticket, ...(text.title !== undefined && { title: text.title }), ...(text.description !== undefined && { description: text.description }), updatedAt: new Date(Date.parse(entry.ticket.updatedAt ?? EPOCH) + 1000).toISOString() };
    },
  };
}

function claimOf(held: Tickets, claimed: TicketClaim[]): Required<Pick<TicketSource, "claim">> {
  return {
    async claim(key, claimant) {
      const entry = heldOf(held, key);
      if (entry.claimant === claimant) return;
      entry.claimant = claimant;
      claimed.push({ key, claimant });
    },
  };
}
