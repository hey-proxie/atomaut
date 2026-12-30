// @ts-check
/**
 * `POST /api/tracker/<KEY>/move` with `{ repo?, state?, who?, confirm }` (HEY-138, HEY-318): a ticket of another board's repository is moved to that board, in one call.
 *
 * THE ROUTE `move_ticket` (`mcp/tickets/move-tool.ts`) POSTS. A person did this by hand for each ticket: filed it again on the other board, cancelled it here and removed it. It runs those steps in that order, and FILES BEFORE IT ACTS HERE: acting
 * here first could leave a cancelled ticket with no new one. What the owning board answered is written at once, in `moved-tickets.json` (`move-record.ts`) and on a queued run (`Entry.refiled`), so a step that fails after it is
 * finished by the same call again, which files nothing.
 *
 * NO STEP DONE HERE IS DONE AGAIN. Each is written as it is done (`progress`), and the next call starts at the first that was not: a second comment or Decisions entry would be a second record of one move. A state
 * already set stands, whatever a later call names.
 *
 * A LIVE RUN IS LEFT ALONE, since cancelling would close the ticket under its worker: it is stopped first. One that started while its ticket was being filed is answered with `byHand`.
 *
 * ONLY A TICKET WITH NOTHING TO LOSE IS MOVED. A queued or finished run can have an open pull request or merged plan steps (`startedWorkOf`): cancelling its ticket would drop what answers them, as `remove` refuses to. A ticket
 * already closed is not filed again, and a tracker that cannot close it here is refused before anything is filed.
 *
 * IT LIVES UNDER `/api/tracker/`, WHICH THE TICKET HOOK REFUSES TO EVERY RUN (`BOARD_ROUTE_REFUSAL`): no run moves a ticket.
 */

import type { Answer } from "../board-routes/index.types.ts";
import { commonRefusal, TITLE_CHARS } from "../board-routes/tracker-write-route/request-checks.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import type { Asked,MoveRequest, MoveRouteDependencies } from "./move-route.types.ts";
import { finish } from "./move-route/close-here.ts";
import { fileCopy } from "./move-route/file-copy.ts";
import { keptHereRefusal } from "./move-route/kept-here.ts";
import { earlierMove } from "./move-route/move-progress.ts";
import { BOARD } from "./move-route/move-words.ts";
import { oneAtATime } from "./move-route/one-at-a-time.ts";

const MOVE = /^\/api\/tracker\/([A-Za-z0-9_-]+)\/move$/;

/** An `owner/name`. */
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

/**
 * The route's answer, or undefined when the request is not this route's. A move answers `[200, { key, filed, state, done }]`, and once the ticket is filed elsewhere it answers 200 whatever fails after: `{ key, filed, done, failed }`.
 *
 * @param dependencies what the route acts on
 * @param request the request's method, path and body
 */
export async function moveRoute(dependencies: MoveRouteDependencies, request: MoveRequest): Promise<Answer | undefined> {
  const { method, path, body } = request;
  const key = MOVE.exec(path)?.[1];
  if (method !== "POST" || key === undefined) return undefined;
  const refusal = commonRefusal(body, `moving ${key} to another board`) ?? stateRefusal(body.state) ?? repositoryRefusal(body.repo);
  return refusal === null ? oneAtATime(dependencies, key, () => move({ deps: dependencies, key, body })) : [400, { error: refusal }];
}

/**
 * The same move, made by the board itself for a queued ticket whose repository `repo` it cannot push to (HEY-392, `away-moves.ts`).
 *
 * @param dependencies what the move acts on
 * @param key the ticket's key
 * @param repository the repository it is moved for, as owner/name
 */
export const moveByBoard = (dependencies: MoveRouteDependencies, key: string, repository: string): Promise<Answer> =>
  oneAtATime(dependencies, key, () => move({ deps: dependencies, key, body: { repo: repository, who: BOARD, confirm: true } }));

/**
 * Why `state` is no state's name, or null when it is one or is not given. PURE.
 *
 * @param state the request's `state`
 */
const stateRefusal = (state: unknown): string | null =>
  state === undefined || isStateName(state) ? null : "state must be the name of a state of the ticket's team, on one line";

/**
 * Why `repo` is no repository's name, or null when it is one or is not given. PURE.
 *
 * @param repository the request's `repo`
 */
const repositoryRefusal = (repository: unknown): string | null => (repository === undefined || isRepository(repository) ? null : "repo must be a repository as owner/name");

/**
 * Whether `repo` is an `owner/name`. PURE.
 *
 * @param repository the request's `repo`
 */
const isRepository = (repository: unknown): boolean => typeof repository === "string" && REPOSITORY.test(repository);

/**
 * Whether `state` is one line that can name a state. PURE.
 *
 * @param state the request's `state`
 */
const isStateName = (state: unknown): boolean => typeof state === "string" && state.trim() !== "" && state.length <= TITLE_CHARS && !/[\r\n]/.test(state);

/**
 * File the ticket on the owning board, unless an earlier call did, and then close it here.
 *
 * @param asked the move as it was asked for
 */
async function move(asked: Asked): Promise<Answer> {
  const { deps, key } = asked;
  const entry = find(deps.store.get(), key);
  const earlier = earlierMove(deps, key);
  const kept = keptHereRefusal(deps, key, entry);
  if (kept !== undefined) return [409, { error: `${kept}: ${earlier === undefined ? "nothing was moved" : `nothing more was done; it is already filed as ${earlier.key} on ${earlier.board}`}` }];
  if (earlier !== undefined) return finish({ ...asked, filed: earlier });
  const filed = await fileCopy(asked, entry);
  return "error" in filed ? [filed.status, { error: filed.error }] : finish({ ...asked, filed });
}
