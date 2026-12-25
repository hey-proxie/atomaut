// @ts-check
import type { ServiceCall } from "../../src/plugins/manifest.types.ts";

export const GITHUB_API = "https://api.github.com";

/** The seams a call goes through: the token, the `fetch` that sends it, and the board's outside client that times, retries and counts it. */
export type Client = Readonly<{ token: string; request: typeof fetch; outside: ServiceCall }>;

/**
 * A call made once, with nothing to time or retry: what a source made without the board's client does (doctor, and a process that is not the board).
 *
 * @param attempt the call, given the signal that aborts it
 */
export const callOnce: ServiceCall = (attempt) => attempt(new AbortController().signal);

/**
 * An error that carries the HTTP `status` GitHub answered with, as data (tracker contract 1.7). The board retries a 5xx by this status, without reading the message.
 *
 * @param message the text of the error
 * @param status the HTTP status GitHub answered with
 */
export const answered = (message: string, status: number): Error => Object.assign(new Error(message), { status });

/** Whether `error` is an answer of `status`. */
export const isStatus = (error: unknown, status: number): boolean => (error as { status?: unknown } | null)?.status === status;

/**
 * One call through the outside client: the attempt is given its signal, the answer's status is what the client classes, and a body not used is let go so its connection closes. The call goes through the injected `fetch`, so the plugin's tests answer from an in-memory repository. The plugin keeps no retry loop of its own, and a POST is made once, since a second try could post a comment twice.
 *
 * @param client the token, the fetch and the outside client the call goes through
 * @param url the full address to call
 * @param init the request's method, headers and body
 */
const send = (client: Client, url: string, init: RequestInit): Promise<Response> => client.outside((signal) => client.request(url, { ...init, signal }), {
  statusOf: (response) => response.status,
  release: (response) => response.arrayBuffer(),
  once: init.method === "POST",
});

/** How much of a refusal's body its error carries. */
const MESSAGE_CHARS = 200;

/** The size of a page GitHub lists: its largest. */
export const PAGE_SIZE = 100;

/**
 * Every item of a listed path, page by page until a short one: `path` carries its own query, and the page is added to it.
 *
 * @param client the token, fetch and outside client the pages are read with
 * @param path the listed path, which may carry its own query
 */
export async function fetchAllPages<T>(client: Client, path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page += 1) {
    const added = await collectPage(client, `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`, all);
    if (added < PAGE_SIZE) return all;
  }
}

/** Reads the one page at `path` with `client`, adds its items to `all`, and answers how many it held. */
async function collectPage<T>(client: Client, path: string, all: T[]): Promise<number> {
  const items = await callGitHub<T[]>(client, "GET", { path });
  all.push(...items);
  return items.length;
}

/**
 * Calls `method path` of GitHub's REST API with `body` as JSON, and answers the parsed answer (null for an empty one). THROWS an error carrying the status for any answer that is not 2xx,
 * so a caller tells a missing issue (404) from a refusal by `isStatus`.
 *
 * @param client the token, fetch and outside client the call uses
 * @param method the HTTP method
 * @param request the path and the body of the call
 * @param request.path the path below the API's address, with its query
 * @param request.body the JSON body to send, when there is one
 */
export async function callGitHub<T>(client: Client, method: string, { path, body }: { path: string; body?: unknown }): Promise<T> {
  const response = await send(client, `${GITHUB_API}${path}`, {
    method,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${client.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw answered(`GitHub answered ${response.status} to ${method} ${path}: ${text.slice(0, MESSAGE_CHARS)}`, response.status);
  return (text === "" ? null : JSON.parse(text)) as T;
}
