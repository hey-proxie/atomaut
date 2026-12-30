import type { ServiceCall } from "../../src/plugins/manifest/dependencies.types.ts";
import type { CallLog } from "./calls/call-log.types.ts";

/** The fetch that sends a request to Linear. */
export type Fetch = typeof fetch;

/**
 * The seams every call to Linear goes through: the key, which goes only to Linear, the address of its GraphQL endpoint, the `fetch` that sends it (the board gives one that opens a connection for each call, so none can be stale), the board's outside client (`outside`), which times, retries, holds off and counts each call, the log of attempts kept for doctor, and where a failed attempt is said.
 */
export type Client = Readonly<{ key: string; endpoint: string; request: Fetch; outside: ServiceCall; calls: CallLog; log: (line: string) => void }>;

/** A GraphQL operation: its text and its variables, and who is told of an attempt that got no answer. */
export type Operation = Readonly<{ text: string; variables: Record<string, unknown>; unanswered?: () => void }>;

/** Where the tracker's key is read from: the macOS Keychain by service name, or a mode-600 file. */
export type KeySource = Readonly<{ keychain: string } | { path: string }>;

/** A GraphQL request as a test's fake Linear records it: its query text and its variables. */
export type SentOperation = { query: string; variables: Record<string, unknown> };

/** The implementation the loader hands back for the plugin, of which only `assigned` is read. */
export type AssignedImplementation = { assigned: unknown };

/** A request a test's fake fetch records: its address and the authorization it was sent with. */
export type SentRequest = { url: string; authorization: string };

/** The options a test passes to create the source, which may ask the board's call count to be kept. */
export type CallOptions = { recordCalls?: true };

/** A request a test's fake Linear records with its key: the query, its variables and the key it was sent with. */
export type AskedRequest = { query: string; variables: Record<string, unknown>; key: string | null };
