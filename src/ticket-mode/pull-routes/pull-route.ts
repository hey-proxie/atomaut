// @ts-check
/**
 * The pull request routes under `/api/pulls/`: read one, list the approved ones that wait, close one, and have one reviewed. This file picks the route; the parts carry it out.
 */

import { heldRoute } from "./held-route.ts";
import type { Answer,PullRouteDependencies } from "./index.types.ts";
import { pullReviewRoute } from "./pull-review-route.ts";
import type { PullRouteRequest } from "./pull-route.types.ts";
import { closeSalvaged } from "./pull-route/close.ts";
import { resolved } from "./pull-route/pull-reference.ts";
import { readRecord } from "./pull-route/read-record.ts";
import { unqueuedRoute } from "./unqueued-route.ts";

/**
 * The pull request routes: `GET /api/pulls/record?pull=<ref>` reads one in full, `GET /api/pulls/unqueued` lists the approved ones that are neither armed nor queued, `GET /api/pulls/held` lists the ones the board holds and what each waits for, `POST /api/pulls/close` closes one after salvaging it, and `POST /api/pulls/review` starts or restarts its reviewer. Undefined for any other request. A malformed request, a missing `confirm: true` or a code host or tracker
 * without the operation is a 400, a ticket the tracker does not have a 404, no decision to close or a pull request that is not open a 409 (and a ticket whose Decisions another write holds), a close the code host refuses a 502 with its own
 * sentence, and a read that could not be made a 503. The ticket hook refuses these paths to every run (`BOARD_PULL_ROUTE_REFUSAL`), so runs never close, review, arm, rerun or rebase a pull request this way.
 * @param dependencies what the routes read and write through
 * @param method the request's method
 * @param given the request's path, body and query
 * @param given.path the request's path
 * @param given.body the request's body, as parsed
 * @param given.query the request's query string
 */
export async function pullRoute(dependencies: PullRouteDependencies, method: string, given: PullRouteRequest): Promise<Answer | undefined> {
  const { path, body, query } = given;
  if (method === "GET" && path === "/api/pulls/record") return readRecord(dependencies, query);
  if (method === "GET" && path === "/api/pulls/unqueued") return unqueuedRoute(dependencies);
  if (method === "GET" && path === "/api/pulls/held") return heldRoute(dependencies.stateDir);
  if (method === "POST" && path === "/api/pulls/close") return closeSalvaged(dependencies, body);
  if (method === "POST" && path === "/api/pulls/review") return pullReviewRoute({ review: dependencies.review, resolve: (ref) => resolved(dependencies, ref) }, body);
  return undefined;
}
