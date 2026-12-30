import type { ListedAgent } from "../../../src/agents/herdr-agents.ts";
import type { ReviewerBoard } from "../../../src/plugins/manifest/reviewer.types.ts";
import type { Seat } from "./port-context.types.ts";
import type { PortRefusal } from "./review-start.types.ts";

/** A seat's workspaces closed: the answer of a close that went through. */
export type ClosedAnswer = Readonly<{ state: "closed" }>;

/** The options of a retire: the pull request's url, and whether the reviewer is retired even while it is working. */
export type RetireOptions = Readonly<{ pr: string; stalled: boolean }>;

/** What a retire needs to close the seat's workspaces before its checkout goes: the pull request, the seat and the workspaces listed under its label. */
export type WorkspacesFirstOptions = { pr: string; seat: Seat; holders: readonly ListedAgent[] };

/** What a retire needs to remove the seat's checkout: the pull request, the seat and the board its head is read from. */
export type CheckoutRemovalOptions = { pr: string; seat: Seat; board: ReviewerBoard };

/** The uncommitted paths of a checkout, or the refusal when they could not be read. */
export type UncommittedRead = PortRefusal | { paths: string[] };

/** What a retire reports about the uncommitted changes it discards: the seat, the pull request, its head, its checkout and the changed paths. */
export type DiscardReportOptions = { label: string; pr: string; head: string; path: string; paths: readonly string[] };

/** A checkout being retired: its path, its uncommitted paths and its pull request's number. */
export type CheckoutChanges = Readonly<{ path: string; changed: readonly string[]; number: number }>;
