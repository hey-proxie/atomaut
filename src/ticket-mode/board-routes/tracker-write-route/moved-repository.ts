// @ts-check
/** module: a ticket for a clone whose repository moved, filed on the board that owns it now */
import type { Priority } from "../../../plugins/contracts/tracker-records.ts";
import { nameOf } from "../../pool/pool-answer.ts";
import { ownerWanted } from "../../repo-holds/owning-board.ts";
import type { OwnerAnswer } from "../../repo-holds/owning-board.types.ts";
import type { Answer, Body } from "../index.types.ts";
import type { MovedClone, TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { refuse, whoOf } from "./request-checks.ts";

/**
 * The clone `body` names and where its repository went, when the board holds it because it moved.
 *
 * @param dependencies what says where a clone's repository went
 * @param body the request's body
 */
export function movedRepositoryOf(dependencies: TrackerWriteDependencies, body: Body): MovedClone | undefined {
  const repository = body.repo as string | undefined;
  const moved = repository === undefined ? undefined : dependencies.movedRepo?.(repository);
  return moved === undefined ? undefined : { repo: repository as string, movedTo: moved.movedTo };
}

/**
 * The ticket of `body`, for a clone whose repository moved: filed on the board that owns it and answered `[200, { key, url, board, movedTo }]`. Nothing is filed here. A `parent`, a ticket of this board's tracker,
 * is a 409, as is a repository no connection owns; an owning board that could not be reached or refused is a 502.
 *
 * @param dependencies what files on the owning board
 * @param body the request's body
 * @param moved the clone and where its repository went
 */
export async function fileOnOwner(dependencies: TrackerWriteDependencies, body: Body, moved: MovedClone)
: Promise<Answer> {
  const { repo, movedTo } = moved;
  const notHere = `${repo} moved to ${movedTo}: this board does not file its tickets`;
  if (typeof body.parent === "string") return refuse(409, `${notHere}, and ${body.parent} is a ticket of this board's tracker: file it without a parent`);
  const answer = await dependencies.fileElsewhere?.(movedTo, { title: (body.title as string).trim(), description: body.description as string,
    priority: (body.priority as Priority | undefined) ?? "none", who: await nameOf(dependencies.source, whoOf(body).who) });
  return elsewhereAnswer(answer, movedTo, notHere);
}

/**
 * The route's answer for what filing on the owning board came to. PURE.
 *
 * @param answer what it came to, undefined for a board that files on no other
 * @param movedTo where the repository went
 * @param notHere the start of a refusal: why this board does not file it
 */
function elsewhereAnswer(answer: OwnerAnswer | undefined, movedTo: string, notHere: string): Answer {
  if (answer !== undefined && "filed" in answer) return [200, { ...answer.filed, movedTo }];
  if (answer !== undefined && "covered" in answer) return [200, { ...answer.covered, movedTo, covered: true }];
  const unowned = answer === undefined || answer.unowned;
  return unowned ? refuse(409, `${notHere}; ${ownerWanted(movedTo)}`) : refuse(502, `${notHere}, and ${answer.refused}`);
}
