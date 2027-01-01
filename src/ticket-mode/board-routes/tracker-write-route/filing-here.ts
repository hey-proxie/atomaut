/** A ticket filed through this board's own tracker. */

import type { Priority } from "../../../plugins/contracts/tracker-records.ts";
import { nameOf } from "../../pool/pool-answer.ts";
import type { Answer, Body } from "../index.types.ts";
import type { SameTicket, TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { refusalIfMissing } from "./missing-ticket.ts";
import { refuse, whoOf } from "./request-checks.ts";
import { fileWith, NO_FILING } from "./ticket-creation.ts";

/**
 * The ticket of a checked `body`, filed through this board's tracker.
 *
 * @param dependencies what the routes write through
 * @param body the request's body
 * @param sameAs how a repeat knows its ticket, when the description may have grown since
 */
export async function fileHere(dependencies: TrackerWriteDependencies, body: Body, sameAs?: SameTicket): Promise<Answer> {
  const { source } = dependencies;
  if (source.createTicket === undefined) return refuse(400, NO_FILING);
  const parent = typeof body.parent === "string" ? body.parent : null;
  const absent = parent === null ? null : await refusalIfMissing(source, parent, "nothing was filed");
  if (absent !== null) return absent;
  return fileWith(dependencies, { title: (body.title as string).trim(), description: body.description as string, priority: (body.priority as Priority | undefined) ?? "none", parent,
    who: await nameOf(source, whoOf(body).who), decision: "filed this ticket through atomaut mcp", ...(sameAs !== undefined && { sameAs }) });
}
