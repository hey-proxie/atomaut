// @ts-check
/** module: a filing asked with `unlessCovered`: not filed when the tracker already has a ticket that covers it */
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { placeField } from "../../board-filing/pending.ts";
import { coveredBy } from "../../board-filing/settle-group/covering.ts";
import type { Covering } from "../../board-filing/settle-group/covering.types.ts";
import { commentFoundOnce, coveringOf } from "../../board-filing/settle-group/same-defect.ts";
import type { Found } from "../../board-filing/settle-group/same-defect.types.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import type { Answer, Body } from "../index.types.ts";
import type { SearchingDependencies, TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { fileHere } from "./filing-here.ts";
import { refuse, whoOf } from "./request-checks.ts";

/**
 * Filed through this board's tracker unless it already has a ticket that covers it: `[200, { key, covered: true }]` for the covering ticket, a 503 when the search failed or a matching ticket's comments could not be read, a 502 when a ticket that only says the same in other words could not be commented on, and a 400
 * when the tracker cannot search, all filing nothing.
 *
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
export async function fileUnlessCovered(dependencies: TrackerWriteDependencies, body: Body): Promise<Answer> {
  const { source } = dependencies;
  if (!hasFeatures(source, "search")) return refuse(400, "this instance's tracker cannot search, so a filing that asks unlessCovered is not filed");
  const covering = await coveringOfFiling({ ...dependencies, source }, body);
  if (covering.state === "covered") return covering.alike === true ? coveredByAlike(dependencies, body, covering.key) : [200, { key: covering.key, covered: true }];
  if (covering.state === "unknown") return refuse(503, "the tracker could not be searched for the title, so nothing was filed (a matching ticket's comments that cannot be read count too): see the board's log for why");
  return fileHere(dependencies, body);
}

/**
 * What the tracker says of the filing `body` asks: a ticket covers it by naming its title, and, for one that says who found it, by a title like it or the same place where the tracker takes comments and reads them back, which is what keeps the finding there once.
 *
 * @param dependencies what the routes write through
 * @param body the request's checked body
 */
function coveringOfFiling(dependencies: SearchingDependencies, body: Body): Promise<Covering> {
  const { source, now, recentlyArchived, say = (): void => {} } = dependencies;
  const tracker = { source, at: now(), recentlyArchived };
  const title = (body.title as string).trim();
  const foundBy = body.foundBy as readonly string[] | undefined;
  if (foundBy === undefined || source.comment === undefined || source.readComments === undefined) return coveredBy(tracker, say, title);
  return coveringOf(tracker, say, { title, ...placeField({ title, description: body.description as string }), runKeys: foundBy, heldTitles: [] });
}

/**
 * Keep the text of a finding on the ticket `key`, which says the same in other words, and only then answer that `key` covers it.
 *
 * @param dependencies what the routes write through
 * @param body the request's checked body
 * @param key the ticket
 */
async function coveredByAlike(dependencies: TrackerWriteDependencies, body: Body, key: string): Promise<Answer> {
  const found = { title: (body.title as string).trim(), description: body.description as string, who: whoOf(body).who ?? "" };
  return (await commentRefusal(dependencies.source, key, found)) ?? [200, { key, covered: true }];
}

/**
 * The 502 when `found` could not be written on the ticket `key`, or null once it is there.
 *
 * @param source the tracker's source
 * @param key the ticket
 * @param found the finding, and who found it
 */
async function commentRefusal(source: TicketSource, key: string, found: Found): Promise<Answer | null> {
  try {
    await commentFoundOnce(source, key, found);
    return null;
  } catch (error) {
    return refuse(502, `${key} has a title like this one or names the same place, and could not be commented on, so nothing was filed: ${firstLine(error)}`);
  }
}
