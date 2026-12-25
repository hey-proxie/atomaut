// @ts-check
/**
 * The routes `follow_pr` calls: `GET /api/pulls/followed` lists the followed pull requests, and `POST /api/pulls/follow` with `{ pull, stop?, confirm: true }` starts or ends one's following.
 *
 * A bad body, or a repository whose owner is none of the board's repositories' owners, is a 400, a board whose pool follows nothing a 501, and the pool's refusals keep their status. The ticket hook refuses both paths to every run
 * (`BOARD_PULL_ROUTE_REFUSAL`).
 */
import type { PullRerunRequest } from "../pull-routes/pull-rerun-route.types.ts";
import type { PullRef, PullRouteDependencies } from "../pull-routes/index.types.ts";
import { resolved } from "../pull-routes/pull-route.ts";
import { HandReviewRefusal } from "../pool-reviewers/pool-review-by-hand.ts";
import { commonRefusal } from "../board-routes/tracker-write-route.ts";
import type { Following } from "./following.ts";

type Answer = [number, unknown];

/** What the routes are given: how a reference is read, the board's repositories, and the pool's following, absent on a board whose pool has none. */
export type FollowRouteDeps = PullRouteDependencies & Readonly<{ following?: Following }>;

const refuse = (status: number, error: string): Answer => [status, { error }];

/**
 * The answer of the following's routes to `request`, or undefined for any other request.
 * @param deps the pool's following and the reference reader
 * @param request the request's method, path and JSON body
 */
export async function followRoute(deps: FollowRouteDeps, request: PullRerunRequest): Promise<Answer | undefined> {
  const { method, path, body } = request;
  const isList = method === "GET" && path === "/api/pulls/followed";
  if (!isList && !(method === "POST" && path === "/api/pulls/follow")) return undefined;
  if (deps.following === undefined) return refuse(501, "this board's pool follows no pull request by hand");
  return isList ? [200, { pulls: deps.following.list() }] : change(deps, deps.following, body);
}

/** Start or end the following `body` asks for, through `following`, its reference read with `deps`. */
async function change(deps: FollowRouteDeps, following: Following, body: PullRerunRequest["body"]): Promise<Answer> {
  const refusal = commonRefusal(body, "following a pull request")
    ?? (body.stop === undefined || typeof body.stop === "boolean" ? null : "stop must be true or false");
  if (refusal !== null) return refuse(400, refusal);
  const named = await resolved(deps, body.pull);
  if ("error" in named) return refuse(400, named.error);
  return body.stop === true ? [200, following.stop(named.pull.url)] : start(deps, following, named.pull);
}

/** Start the `following` of `pull`, unless its repository is outside the organisation of the board's repositories, which `deps` names. */
async function start(deps: FollowRouteDeps, following: Following, pull: PullRef): Promise<Answer> {
  const outside = outsideWords(pull, await deps.repositories());
  return outside === null ? started(following, pull.url) : refuse(400, outside);
}

/** The answer of `following` to the start for the pull request at `url`, its refusals with their status. */
async function started(following: Following, url: string): Promise<Answer> {
  try {
    return [200, await following.start(url)];
  } catch (err) {
    if (err instanceof HandReviewRefusal) return refuse(err.status, err.message);
    throw err;
  }
}

const ownerOf = (repository: string): string => repository.split("/")[0].toLowerCase();

/** Why `pull` is refused when its repository's owner is none of the owners of the board's `repositories`, else null. PURE. */
function outsideWords(pull: PullRef, repositories: readonly string[]): string | null {
  const owners = [...new Set(repositories.map(ownerOf))];
  if (owners.includes(ownerOf(pull.repository))) return null;
  const known = owners.length === 0 ? "the board names no repositories" : `the board works in ${owners.join(", ")}`;
  return `${pull.short} is outside the board's organisation (${known}): the board reviews no pull request there, so it is not followed`;
}
