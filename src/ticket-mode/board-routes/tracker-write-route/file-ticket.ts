// @ts-check
/** module: `POST /api/tracker/tickets`: where a new ticket goes, to the board that owns its repository, to the ticket that covers it, or to this tracker */
import { fileFindings } from "../../board-filing/into-ticket/file-findings.ts";
import type { Answer, Body } from "../index.types.ts";
import type { TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { fileUnlessCovered } from "./covering.ts";
import { fileHere } from "./filing-here.ts";
import { fileOnOwner, movedRepositoryOf } from "./moved-repository.ts";
import { commonRefusal, refuse, ticketRefusal } from "./request-checks.ts";

/**
 * `POST /api/tracker/tickets` with `{ title, description, priority?, parent?, repo?, unlessCovered?, foundBy?, who?, confirm }`: the ticket filed, its Decisions entry already in its description, or sent to the board that owns `repo` when it moved.
 * With `findings` (HEY-674: held ids) the description may be left out, and their texts are the ticket's parts (`board-filing/into-ticket/`). With `unlessCovered: true` (HEY-218: the board's own sweep sends it for a finding of a moved repository) a ticket filed here is filed only when this tracker has no open ticket, nor one closed in the last 7 days, that names the title: else nothing is
 * filed and the answer is `[200, { key, covered: true }]`. With `foundBy` as well (HEY-420: the keys of the runs whose workers found it), an open ticket whose title is only like it covers it too, and the finding is kept there as a comment.
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
export async function fileTicket(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const checked = body.findings === undefined || body.description !== undefined ? body : { ...body, description: "" };
  const refusal = commonRefusal(checked, "filing a ticket") ?? ticketRefusal(checked);
  if (refusal !== null) return refuse(400, refusal);
  if (body.findings !== undefined) return fileFindings(dependencies, checked);
  const moved = movedRepositoryOf(dependencies, body);
  if (moved !== undefined) return fileOnOwner(dependencies, body, moved);
  return body.unlessCovered === true ? fileUnlessCovered(dependencies, body) : fileHere(dependencies, body);
}
