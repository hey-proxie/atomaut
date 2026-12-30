// @ts-check
/** module: posting one comment on a ticket (`/comment`) */
import { hasFeatures } from "../../../plugins/has-features.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { isTicketArchived } from "../../missing-tickets/archived.ts";
import type { Answer, Body } from "../index.types.ts";
import { earlierComment } from "../repeated-writes.ts";
import type { CommentingDependencies, TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { refusalIfMissing } from "./missing-ticket.ts";
import { commonRefusal, isText, refuse, TEXT_CHARS } from "./request-checks.ts";

/**
 * `POST /api/tracker/<KEY>/comment` with `{ body, confirm }`: one comment posted on the ticket.
 * A comment is its own record on the ticket and writes no Decisions entry; a reviewer may change that by calling `recordDecision`.
 * @param dependencies what the routes write through
 * @param key the ticket's key, from the path
 * @param body the request's checked body
 */
export async function commentOn(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = commonRefusal(body, `commenting on ${key}`) ?? (isText(body.body, TEXT_CHARS) ? null : `body must be the comment, of at most ${TEXT_CHARS} characters, and it is empty or longer`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (!hasFeatures(source, "comment")) return refuse(400, `this instance's tracker cannot post comments: nothing was posted on ${key}`);
  const absent = await refusalIfMissing(source, key, "nothing was posted");
  if (absent !== null) return absent;
  return (await earlierComment(source, key, body.body as string)) ?? postComment({ ...dependencies, source }, key, body.body as string);
}

/** The comment `body` posted on `key` through `dependencies`' tracker, or its refusal. */
async function postComment(dependencies: CommentingDependencies, key: string, body: string): Promise<Answer> {
  return (await postRefusal(dependencies, key, body)) ?? [200, { key }];
}

async function postRefusal(dependencies: CommentingDependencies, key: string, body: string): Promise<Answer | null> {
  try {
    await writeComment(dependencies, key, body);
    return null;
  } catch (error) {
    if (isTicketArchived(error)) return refuse(409, `${key} is archived and takes no comment: nothing was posted`);
    return refuse(502, `the tracker did not post the comment on ${key}: ${firstLine(error)}`);
  }
}

async function writeComment(dependencies: CommentingDependencies, key: string, body: string): Promise<void> {
  await dependencies.source.comment(key, body);
  dependencies.commented?.(key.toUpperCase());
}
