// @ts-check
/**
 * The routes of held filings (HEY-160): `GET /api/filings` lists them, grouped (`held.ts`), and `POST /api/filings/release`, `/dismiss` and `/merge` are a person's decisions about them. THE ROUTES FILE NOTHING. They write the person's marks
 * (`marks.ts`), and the filing pass (`sweep.ts`), which is the one filer, acts on them at its next tracker refresh: a route that filed by itself could file at the same moment as a running pass, and file the same finding twice.
 */
import type { Answer, Body, FilingsBoard, FilingsRequest } from "./route.types.ts";
import { dismiss } from "./route/dismiss.ts";
import { list, listWithTriage } from "./route/listing.ts";
import { merge } from "./route/merge.ts";
import { release } from "./route/release.ts";

/**
 * The filings routes of `board`, or undefined when `request` names another route. A file that cannot be read THROWS, which the board answers with a 500 and the sentence.
 * @param board the board's state and clock
 * @param request the request's method, path, JSON and query
 */
export function filingsRoute(board: FilingsBoard, request: FilingsRequest): Answer | undefined {
  const { method, path } = request;
  if (method === "GET" && path === "/api/filings") return list(board, request.query?.get("state") ?? "held");
  return method === "POST" ? act(board, path, (request.body ?? {}) as Body) : undefined;
}

/**
 * `GET /api/filings?triage=1` (HEY-675), or undefined for any other request. It is apart from {@link filingsRoute}, whose routes answer at once: the triage record is read on a thread, so only a caller that asks pays for it.
 * @param board the board's state, clock and triage settings
 * @param request the request's method, path and query
 */
export function filingsWithTriageRoute(board: FilingsBoard, request: FilingsRequest): Promise<Answer> | undefined {
  const { method, path, query } = request;
  return method === "GET" && path === "/api/filings" && query?.has("triage") === true ? listWithTriage(board, query.get("state") ?? "held") : undefined;
}

/**
 * The action `path` names, done, or undefined when it names none.
 * @param board the board's state and clock
 * @param path the request's path
 * @param body the request's JSON
 */
function act(board: FilingsBoard, path: string, body: Body): Answer | undefined {
  if (path === "/api/filings/release") return release(board, body);
  if (path === "/api/filings/dismiss") return dismiss(board, body);
  return path === "/api/filings/merge" ? merge(board, body) : undefined;
}
