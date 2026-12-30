import type { NewStateType, TrackerSetup } from "../../src/plugins/contracts/tracker/setup.types.ts";
import type { LinearCalls } from "./tickets/tracker-writes.types.ts";

/** The contract's setup, and the key of the team a ticket with no parent is filed in: `tickets.pick`'s, else the workspace's only team. */
export type LinearSetup = TrackerSetup & Readonly<{ filingTeam: () => Promise<string> }>;

/** The part of the Linear calls that reads. */
export type Query = Pick<LinearCalls, "query">;

/** The part of the Linear calls that reads and creates. */
export type Creating = Pick<LinearCalls, "query" | "create">;

/** A workflow state a team has: its name and its type. */
export type StateSummary = Readonly<{ name: string; type: string }>;

/** Linear's answer to a read of a team's workflow states. */
export type WorkflowStatesLookup = { workflowStates: { nodes: StateSummary[] } };

/** Linear's answer to a read of the labels a team and the workspace hold. */
export type LabelsLookup = { issueLabels: { nodes: { name: string; isGroup: boolean }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

/** The team and title an epic is looked up by. */
export type EpicSearch = Readonly<{ id: string; title: string }>;

/** Linear's answer to a search for epics by title: the identifiers it finds. */
export type EpicsLookup = { issues: { nodes: { identifier: string }[] } };

/** An epic Linear holds, by its key, such as A11-12. */
export type EpicKey = Readonly<{ key: string }>;

/** The input a workflow state is created from: its team, name, type and colour. */
export type StateInput = Readonly<{ teamId: string; name: string; type: NewStateType; color: string }>;

/** Linear's answer to a state create: whether it succeeded. */
export type StateCreated = { workflowStateCreate: { success: boolean } };

/** The input a label is created from: its team and name. */
export type LabelInput = Readonly<{ teamId: string; name: string }>;

/** Linear's answer to a label create: whether it succeeded. */
export type LabelCreated = { issueLabelCreate: { success: boolean } };

/** The input an epic is created from: its team, title and description. */
export type EpicInput = Readonly<{ teamId: string; title: string; description: string }>;

/** The identifier of an issue Linear created, such as A11-12. */
export type IssueIdentifier = { identifier: string };
