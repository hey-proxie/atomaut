import type { DatabaseSync, StatementSync } from "node:sqlite";

/** What a wake did (agent-org#487). On a `wake` event `outcome` is one of these or `null`; on a queue exit it is `merged` | `unmerged`: the kinds do not overlap. */
export type WakeOutcome = "wrote" | "no-op" | "escalated";

/** The tokens a message's tool results cost the window, and the tool they came from (`mixed` when more than one). */
export type ToolRead = { tool: "Read" | "Grep" | "Glob" | "mixed"; tokens: number | null };

/** `tools` names each call of a message, and `commands` the head (`commandHead`) of each `Bash` call among them. */
export type ToolCall = { tools: string[]; commands: string[] };

/** A connection, and its statements, each prepared once. */
export type IndexDatabase = { db: DatabaseSync; statement: (sql: string) => StatementSync; };

/** Where an event's line is, without its newline. */
export type Location = { offset: number; length: number; };

/** The store open for reading and blanking: `fd` is the file at `path` when it was opened. */
export type StoreFile = { path: string; fd: number; };
