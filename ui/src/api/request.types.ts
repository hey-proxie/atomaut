import type { ViewConnection } from "./types.ts";

/** The browser's `fetch`, or a stand-in a test gives. */
export type Fetch = typeof fetch;

/** One call: its method, its path from `/api` on with any query, and its JSON body when it has one. `keepalive` lets the request finish after the page that sent it has gone (a reload), as a sm */
export type Call = Readonly<{ method: "GET" | "POST"; path: string; body?: unknown; signal?: AbortSignal; keepalive?: boolean }>;

/** Where a call is addressed: under the connection's `/c/<name>`, or at the root for `/api/connections` and for a null connection. */
export type Target = Readonly<{ connection: ViewConnection | null; fetch: Fetch; atRoot?: boolean }>;
