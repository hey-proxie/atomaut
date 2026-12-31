// @ts-check
import type { Answer } from "./index.types.ts";
import type { TrackerWriteDependencies, TrackerWriteRequest } from "./tracker-write-route.types.ts";
import { commentOn } from "./tracker-write-route/comment.ts";
import { fileTicket } from "./tracker-write-route/file-ticket.ts";
import { linkTickets, unlinkTickets } from "./tracker-write-route/relations.ts";
import { moveState } from "./tracker-write-route/state-move.ts";

/**
 * The tracker write routes: `POST /api/tracker/tickets` files a ticket, and `POST /api/tracker/<KEY>/comment`, `/state`, `/link` and `/unlink` comment on, move, relate and unrelate one. Undefined for any other request. A malformed
 * request, a missing `confirm: true` or a tracker without the write is a 400, a ticket the tracker does not have a 404, a ticket whose Decisions another write holds a 409, a write the tracker refuses a 502 with its
 * own sentence, and a tracker that cannot be read a 503.
 * The MCP server's writes come here and write through the enabled tracker's source, as the decision route does: atomaut is tracker-agnostic, and the MCP server holds no tracker key.
 * It lives under `/api/tracker/`, which the ticket hook refuses to every run (`BOARD_ROUTE_REFUSAL`): runs never write the tracker this way, and workers never call these routes, since the board files their findings through `fileWith`.
 * @param dependencies what the routes write through
 * @param request the request, with its method, path and parsed body
 * @param request.method the request's method
 * @param request.path the request's path
 * @param request.body the request's parsed body
 */
export async function trackerWriteRoute(dependencies: TrackerWriteDependencies, request: TrackerWriteRequest): Promise<Answer | undefined> {
  const { method, path, body } = request;
  if (method !== "POST" || !path.startsWith("/api/tracker/")) return undefined;
  if (path === "/api/tracker/tickets") return fileTicket(dependencies, body);
  const write = /^\/api\/tracker\/([A-Za-z0-9_-]+)\/(comment|state|link|unlink)$/.exec(path);
  if (write === null) return undefined;
  const [, key, verb] = write;
  if (verb === "comment") return commentOn(dependencies, key, body);
  if (verb === "state") return moveState(dependencies, key, body);
  if (verb === "unlink") return unlinkTickets(dependencies, key, body);
  return linkTickets(dependencies, key, body);
}
