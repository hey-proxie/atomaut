import type { Assignee } from "../../../src/plugins/contracts/tracker-records.types.ts";

/** How many tickets each assignee holds, by their id; the tickets nobody holds are under null. */
export type HeldTickets = Map<string | null, { assignee: Assignee | null; count: number }>;

/** One page of open tickets, each with only its assignee, and where the next page starts. */
export type OpenTicketsPage = { issues: { nodes: { assignee: Assignee | null }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

/** The key's own person as Linear answers the viewer query: their id, and their name and email, either of which may be unset. */
export type ViewerAnswer = { viewer: { id: string; name: string | null; email: string | null } };

/** A project as Linear answers it: a completed or canceled one has the time it ended. */
export type ProjectNode = { id: string; name: string; completedAt: string | null; canceledAt: string | null };

/** One page of projects, and where the next page starts. */
export type ProjectsPage = { projects: { nodes: ProjectNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

/** One person who holds open tickets, with how many of them are theirs. */
export type PersonCount = { id: string; name: string; count: number };
