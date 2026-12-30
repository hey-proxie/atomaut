import type { Assignee } from "../../../src/plugins/contracts/tracker-records.types.ts";

/** A file a ticket carries as an attachment: its address and its title. */
export type Upload = { url: string; title: string };

/** The attachments Linear lists for a ticket, when the query asked for them. */
export type Attachments = { attachments?: { nodes: Upload[] } };

/**
 * Children and labels are absent from an answer to a query that did not ask for them, and such a ticket is read as having none.
 */
export type IssueNode = {
  identifier: string; title: string; description: string | null; updatedAt: string; createdAt?: string; url: string; branchName: string; priority: number;
  state: { name: string; position: number; type: string }; team: { key: string }; project: { name: string; summary: string | null } | null; assignee: Assignee | null; parent: { identifier: string } | null;
  children?: { nodes: { identifier: string }[] };
  labels?: { nodes: { name: string; parent: { name: string } | null }[] };
} & Attachments;

/** One page of a list of tickets, as Linear answers it. */
export type Connection = { nodes: IssueNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

/** The text of a ticket an update may set: its title and its description. */
export type TextUpdate = { title?: string; description?: string };

/** The id of a ticket, as Linear answers a read of it by its key. */
export type IssueId = { id: string };

/** Linear's answer to an update of a ticket: whether it succeeded. */
export type IssueUpdated = { issueUpdate: { success: boolean } };

/** Linear's answer to a read of the changed tickets: one page of their keys and times, and where the next page starts. */
export type ChangedPage = { issues: { nodes: { identifier: string; updatedAt: string }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

/** The text fields of a ticket read in a batch: its description, its time of update and its priority. */
export type TextFields = { description: string | null; updatedAt: string; priority: number };

/** The state of a ticket read in a batch: only its type. */
export type StateTypeFields = { state: { type: string } };

/** The project of a ticket read in a batch: its summary, or null when the ticket belongs to no project. */
export type ProjectSummaryFields = { project: { summary: string | null } | null };
