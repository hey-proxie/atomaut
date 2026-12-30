// @ts-check
/** module: `POST /api/readiness`: the readiness of the tickets the page names */
import type { ReadinessAnswer, ReadinessBoard, ReadinessRequest, ReadinessView } from "../readiness.types.ts";

/** The most tickets one request may name. */
const MAX_KEYS = 1000;

/**
 * `POST /api/readiness` with `{ keys }`: each named ticket's readiness, from the page's own copy of it (`known`). Off, it answers `on: false` and asks nothing; a ticket the page has no copy of
 * is left out. Any other route is not this one's. The feature ships off, and turns on only when the offline check shows low scores go with more rounds, re-plans or Needs-you.
 *
 * @param board whether the feature is on, the scorer, and the tickets the page has a copy of by key
 * @param request the request: its HTTP method, path and parsed body
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the parsed JSON body, which names the tickets as `keys`
 */
export function readinessRoute(board: ReadinessBoard, request: ReadinessRequest): [number, ReadinessAnswer] | undefined {
  const { method, path, body } = request;
  if (method !== "POST" || path !== "/api/readiness") return undefined;
  if (!Array.isArray(body.keys) || body.keys.length > MAX_KEYS || body.keys.some((key) => typeof key !== "string")) throw new Error(`keys must be a list of at most ${MAX_KEYS} ticket keys`);
  if (!board.on) return [200, { on: false, scores: {} }];
  const scores: Record<string, ReadinessView> = {};
  for (const key of body.keys as string[]) {
    const ticket = board.known.get(key);
    if (ticket !== undefined) scores[key] = board.readiness.readinessOf(ticket);
  }
  return [200, { on: true, scores }];
}
