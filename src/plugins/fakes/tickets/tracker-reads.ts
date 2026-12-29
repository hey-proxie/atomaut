/**
 * The fake tracker's reads: what the board lists, looks up and asks of the tracker, and the project picker's reads. The reads whose calls the board's own reads record add their name to `calls`.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../contracts/tracker.types.ts";
import type { Assignee, Blocker, People, ScopePage, Ticket, TicketComment, TicketText } from "../../contracts/tracker-records.types.ts";
import { changesReadOf } from "./tracker-changes.ts";
import { EPOCH, heldOf, isOpen } from "./tracker-held.ts";
import type { Tickets } from "./tracker-held.types.ts";
import type { BoardComment } from "./tracker-reads.types.ts";

const ME: Assignee = { id: "fake-me", name: "Fake Person" };

/** The state types of a ticket that has not started (contract 1.13): what `labelled` lists. */
const NOT_STARTED = new Set(["backlog", "unstarted"]);

/** What `texts` gives of `ticket`. PURE. */
const textOf = (ticket: Ticket): TicketText => ({ description: ticket.description, updatedAt: ticket.updatedAt ?? EPOCH, priority: ticket.priority });

/**
 * The reads: what the board lists, looks up and asks of the tracker.
 * @param held the tickets the fake holds
 * @param calls the list the reads the board records are recorded in
 * @param comments the comments the board posted
 */
export function readsOf(held: Tickets, calls: string[], comments: readonly BoardComment[]): Required<Pick<TicketSource, "assigned" | "viewer" | "me" | "people" | "scoped" | "read" | "download" | "stateTypes" | "texts" | "changedSince" | "readComments" | "pullStates" | "blockers" | "projectSummaries" | "claims">> {
  return {
    ...assignedAndReadOf(held, calls),
    ...viewerAndScopeReadsOf(held),
    ...downloadReadOf(held, calls),
    ...ticketFieldReadsOf(held),
    ...changesReadOf(held, calls),
    ...readCommentsOf(held, calls, comments),
    ...blockersReadOf(held),
  };
}

function assignedAndReadOf(held: Tickets, calls: string[]): Required<Pick<TicketSource, "assigned" | "read">> {
  return {
    async assigned() {
      calls.push("assigned");
      return held.values().filter(isOpen).map(({ ticket }) => ({ ...ticket, assignee: ME })).toArray();
    },
    async read(key) {
      calls.push(`read ${key}`);
      return held.get(key)?.ticket ?? null;
    },
  };
}

function viewerAndScopeReadsOf(held: Tickets): Required<Pick<TicketSource, "viewer" | "me" | "people" | "scoped">> {
  return {
    viewer: async () => ME.name,
    me: async () => ME,
    async people(): Promise<People> {
      const open = held.values().filter(isOpen).toArray().length;
      return { people: [{ ...ME, count: open }], unassigned: 0, total: open };
    },
    scoped: async (_scope: string, after: string | null): Promise<ScopePage> => ({ tickets: after === null ? held.values().map(({ ticket }) => ticket).toArray() : [], next: null }),
  };
}

/**
 * A ticket the fake was never seeded with has no files, as a core test that downloads for any ticket it queued expects. A file it holds is written into `directory`, as a download is.
 * @param held the tickets the fake holds
 * @param calls the list the call is recorded in
 */
function downloadReadOf(held: Tickets, calls: string[]): Required<Pick<TicketSource, "download">> {
  return {
    async download(ticket, directory) {
      calls.push(`download ${ticket.key}`);
      return (held.get(ticket.key)?.files ?? []).map(({ name, text }) => {
        const path = join(directory, name);
        writeFileSync(path, text);
        return path;
      });
    },
  };
}

/**
 * `pullStates` answers a copy of each ticket's pulls: a pull request linked after a read must not change what the board recorded from it.
 * @param held the tickets the fake holds
 */
function ticketFieldReadsOf(held: Tickets): Required<Pick<TicketSource, "stateTypes" | "texts" | "pullStates" | "claims" | "projectSummaries">> {
  return {
    stateTypes: async (keys) => new Map(keys.flatMap((key) => (held.has(key) ? [[key, heldOf(held, key).statusType] as const] : []))),
    texts: async (keys) => new Map(keys.flatMap((key) => (held.has(key) ? [[key, textOf(heldOf(held, key).ticket)] as const] : []))),
    pullStates: async (keys) => new Map(keys.flatMap((key) => (held.has(key) ? [[key, { ...heldOf(held, key).pulls }] as const] : []))),
    claims: async (keys) => new Map(keys.flatMap((key) => (held.get(key)?.claimant === undefined ? [] : [[key, present(present(held.get(key), "the held ticket with the key").claimant, "the claimant of the held ticket")] as const]))),
    projectSummaries: async (keys) => new Map(keys.flatMap((key) => (held.get(key)?.ticket.projectSummary === undefined ? [] : [[key, present(present(held.get(key), "the held ticket with the key").ticket.projectSummary, "the project summary of the held ticket")] as const]))),
  };
}

/**
 * The people's comments, then the ones the board posted, written as the key's person at the fake's epoch, as a tracker lists every comment on the ticket.
 * @param held the tickets the fake holds
 * @param calls the list the call is recorded in
 * @param comments the comments the board posted
 */
function readCommentsOf(held: Tickets, calls: string[], comments: readonly BoardComment[]): Required<Pick<TicketSource, "readComments">> {
  return {
    async readComments(key) {
      calls.push(`readComments ${key}`);
      const posted = comments.filter((comment) => comment.key === key).map(({ text }): TicketComment => ({ author: ME.name, createdAt: EPOCH, body: text }));
      return { comments: [...heldOf(held, key).discussion, ...posted], complete: true };
    },
  };
}

function blockersReadOf(held: Tickets): Required<Pick<TicketSource, "blockers">> {
  return {
    async blockers(keys) {
      return new Map(keys.flatMap((key): [string, Blocker[]][] => (held.has(key) ? [[key, heldOf(held, key).blockedBy.map((blocker) => blockerOf(held, blocker))]] : [])));
    },
  };
}

/** The blocker `blocker` names, as the board reads it from `held`. */
function blockerOf(held: Tickets, blocker: string): Blocker {
  const { statusType, ticket, pulls, titles } = heldOf(held, blocker);
  return { key: blocker, state: statusType, status: ticket.status, pulls, ...(Object.keys(titles).length > 0 && { titles }) };
}

/**
 * The project picker's reads (contract 1.9): the projects the open tickets are in, a project's open tickets as one page, and a search of the open tickets by key or by words of the title. A search with `closed: true` (contract 1.10) finds a completed, canceled or duplicate ticket too, and one of the open tickets with `alike: true` (contract 1.17) answers all of them.
 * @param held the tickets the fake holds
 */
export function projectReadsOf(held: Tickets): Required<Pick<TicketSource, "projects" | "projectPage" | "search">> {
  const open = (): Ticket[] => held.values().filter(isOpen).map(({ ticket }) => ticket).toArray();
  const every = (): Ticket[] => held.values().map(({ ticket }) => ticket).toArray();
  return {
    projects: async () => [...new Set(open().flatMap(({ project }) => (project === null ? [] : [project])))].toSorted(compareCodeUnits).map((name) => ({ id: `project-${name}`, name })),
    projectPage: async (project, after) => ({ tickets: after === null ? open().filter((ticket) => ticket.project === project) : [], next: null }),
    async search(text, options = {}) {
      const term = text.trim().toLowerCase();
      return term === "" ? [] : (options.closed === true ? every() : open()).filter(({ key, title }) => (options.alike === true && options.closed !== true) || key.toLowerCase() === term || title.toLowerCase().includes(term));
    },
  };
}

/**
 * Contract 1.13's `labelled`: the tickets that carry the label and have not started, in the order they were seeded. The call is recorded in `calls`, as the reads are.
 * @param held the tickets the fake holds, each with its state's type
 * @param calls the list the call is recorded in
 */
export function labelledReadOf(held: Tickets, calls: string[]): Required<Pick<TicketSource, "labelled">> {
  return {
    labelled: async (label) => {
      calls.push(`labelled ${label}`);
      return held.values().filter((entry) => NOT_STARTED.has(entry.statusType) && (entry.ticket.labels ?? []).some((each) => each.name === label)).map(({ ticket, statusType }) => ({ ...ticket, statusType })).toArray();
    },
  };
}
