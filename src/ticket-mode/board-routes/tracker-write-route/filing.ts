// @ts-check
/** module: `POST /api/tracker/tickets`: where a new ticket goes, to the board that owns its repository, to the ticket that covers it, or to this tracker */
import type { Priority } from "../../../plugins/contracts/tracker-records.ts";
import { nameOf } from "../../pool/pool-answer.ts";
import type { Answer, Body } from "../index.types.ts";
import type { TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { fileUnlessCovered } from "./covering.ts";
import { refusalIfMissing } from "./missing-ticket.ts";
import { fileOnOwner, movedRepositoryOf } from "./moved-repository.ts";
import { commonRefusal, refuse, ticketRefusal, whoOf } from "./request-checks.ts";
import { fileWith, NO_FILING } from "./ticket-creation.ts";

/**
 * `POST /api/tracker/tickets` with `{ title, description, priority?, parent?, repo?, unlessCovered?, foundBy?, who?, confirm }`: the ticket filed, its Decisions entry already in its description, or sent to the board that owns `repo` when it moved.
 * With `unlessCovered: true` (HEY-218: the board's own sweep sends it for a finding of a moved repository) a ticket filed here is filed only when this tracker has no open ticket, nor one closed in the last 7 days, that names the title: else nothing is
 * filed and the answer is `[200, { key, covered: true }]`. With `foundBy` as well (HEY-420: the keys of the runs whose workers found it), an open ticket whose title is only like it covers it too, and the finding is kept there as a comment.
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
export async function fileTicket(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const refusal = commonRefusal(body, "filing a ticket") ?? ticketRefusal(body);
  if (refusal !== null) return refuse(400, refusal);
  const moved = movedRepositoryOf(dependencies, body);
  if (moved !== undefined) return fileOnOwner(dependencies, body, moved);
  return body.unlessCovered === true ? fileUnlessCovered(dependencies, body) : fileHere(dependencies, body);
}

/**
 * The ticket of a checked `body`, filed through this board's tracker.
 *
 * @param dependencies what the routes write through
 * @param body the request's body
 */
export async function fileHere(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const { source } = dependencies;
  if (source.createTicket === undefined) return refuse(400, NO_FILING);
  const parent = typeof body.parent === "string" ? body.parent : null;
  const absent = parent === null ? null : await refusalIfMissing(source, parent, "nothing was filed");
  if (absent !== null) return absent;
  return fileWith(dependencies, { title: (body.title as string).trim(), description: body.description as string, priority: (body.priority as Priority | undefined) ?? "none", parent,
    who: await nameOf(source, whoOf(body).who), decision: "filed this ticket through atomaut mcp" });
}
