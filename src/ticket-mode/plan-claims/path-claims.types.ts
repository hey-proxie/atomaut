import type { OtherTicketFolder } from "../board-view/file-holds/other-ticket-folder.types.ts";

/** What another ticket holds in the board's queue: its key, why it holds (`queued`, `running` or `open pull request`), and the repository-prefixed paths. */
export type HeldClaim = Readonly<{ key: string; state: string; paths: readonly string[] }>;

/** One ticket that holds paths inside a folder a plan claims: its key, and the paths it holds there. */
export type ClaimHolder = Readonly<{ key: string; paths: readonly string[] }>;

/** A directory a plan claims that other tickets also write into, and what each of them holds inside it. */
export type FolderClaimMiss = Readonly<{ folder: string; holders: readonly ClaimHolder[] }>;

/** A ticket's paths as a batch's plan names them: its key and its plan paths. */
export type PlannedPaths = Readonly<{ key: string; paths: readonly string[] }>;

/** One row of `claims-given.json` as it is read, before it is checked: any field may be missing. */
export type ClaimRowCandidate = Readonly<{ key?: unknown; state?: unknown; paths?: unknown }> | null;

/** What one ticket's plan claims that the stop hook asks its planner to change: folders other tickets write into, and other tickets' own folders. */
export type ClaimsMiss = Readonly<{ key: string; planDir: string; folders: readonly FolderClaimMiss[]; others: readonly OtherTicketFolder[] }>;
