import { apiBase } from "../../../src/ticket-mode/queue-view/board-view.ts";
import { answerOf, failedToSend, type Answer } from "./answer.ts";
import type { ViewConnection } from "./types.ts";

/** The browser's `fetch`, or a stand-in a test gives. */
export type Fetch = typeof fetch;

/** One call: its method, its path from `/api` on with any query, and its JSON body when it has one. `keepalive` lets the request finish after the page that sent it has gone (a reload), as a small write may. */
export type Call = Readonly<{ method: "GET" | "POST"; path: string; body?: unknown; signal?: AbortSignal; keepalive?: boolean }>;

/** Where a call is addressed: under the connection's `/c/<name>`, or at the root for `/api/connections` and for a null connection. */
export type Target = Readonly<{ connection: ViewConnection | null; fetch: Fetch; atRoot?: boolean }>;

/**
 * The one place a request is built, sent and read. It does what `ui.html`'s `call` does: a same-origin `fetch` carrying the paired browser's session cookie
 * (`credentials: "same-origin"` is the default), a JSON body with its type, and no token of its own, since `ticket:ui` adds the instance's key. A call with `keepalive` finishes though the page is gone.
 * @param target where the request goes
 * @param target.connection the connection it is addressed to, or null
 * @param target.fetch the fetch that sends it
 * @param target.atRoot true to send it to the root instead of under the connection
 * @param call what is sent
 * @param call.method the HTTP method
 * @param call.path the path from `/api` on, with any query
 * @param call.body the JSON body, when the call has one
 * @param call.signal the signal that aborts the request
 * @param call.keepalive true to let the request finish after the page is gone
 */
export async function send<T>({ connection, fetch, atRoot = false }: Target, { method, path, body, signal, keepalive = false }: Call): Promise<Answer<T>> {
  const init: RequestInit = { method, ...(signal === undefined ? {} : { signal }), ...(keepalive ? { keepalive } : {}), ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) };
  try {
    return await answerOf<T>(connection, await fetch(`${atRoot ? "" : apiBase(connection)}${path}`, init));
  } catch (error) {
    return failedToSend(error);
  }
}
