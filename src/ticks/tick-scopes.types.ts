import type { Scope } from "../events/event-queue.ts";

/** What writing a scopes file takes: the path it goes to and the scopes it holds. */
export type ScopesFileWrite = { path: string; scopes: readonly Scope[]; };

/** A scopes file as it was read from disk, before its shape is checked. */
export type ParsedScopesFile = { version?: unknown; scopes?: unknown; };
