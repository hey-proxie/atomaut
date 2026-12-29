import type { Unreadable } from "../lib/unreadable.types.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker-records.types.ts";
import type { Refusal } from "./hook/refusal.types.ts";
import type { SearchRoots } from "./wide-search/wide-search.types.ts";

/** What a tool-use payload carries: the tool that ran, its input, its answer, and the working directory it ran in. */
export type ToolPayload = Readonly<{ tool_name?: string; tool_input?: Record<string, unknown>; tool_response?: unknown; cwd?: unknown }>;

/** The settings a tool call is judged by: its refusals, its connectors, the programs a host runs, the paths it opened, and the notes it adds. */
export type FolderSettings = Readonly<{ refusals: readonly Refusal[]; connectors: readonly RegExp[]; hostPrograms: readonly string[]; searchRoots: SearchRoots; opened: readonly string[]; held: Readonly<{ urls: readonly string[]; problem: string | null }>; notes: readonly (string | undefined)[] }>;

/** What the record of the tickets a new-ticket run created holds: their keys, and their ids, or null when it cannot be read. */
export type CreatedRecord = Readonly<{ created: string[] | Unreadable; createdIds: string[] }>;

/** The fields of a Stop payload the hook reads: the transcript's path and the agent's last message. */
export type StopFields = { transcriptPath?: string; lastMessage?: string };

/** The fields of a Stop payload as the agent sends them. */
export type StopPayload = { transcript_path?: unknown; last_assistant_message?: unknown };

/** The reply of `ticket:pull-now`: the pull request's head, and its body. */
export type PullNowReply = { head?: unknown; body?: unknown };

/** The call that records the tickets a tool call created: the ticket's folder, the tool, its answer, and the trackers' filing contracts. */
export type RecordCreatedCall = Readonly<{ ticketDir: string; toolName: string; response: unknown; writings?: readonly TrackerWriting[] }>;

/** The call that records the opening a tool call left: the ticket's folder, the tool, its input and its answer. */
export type RecordOpenedCall = Readonly<{ ticketDir: string; toolName: string; input: Record<string, unknown>; response: unknown }>;

/** What a test reads from the waiting record a Stop wrote: the question it asked, and when. */
export type WaitingRecord = { question: string; at: number };

/** An outcome file a test writes, as the kind of outcome it names. */
export type OutcomeFile = { kind: string };
