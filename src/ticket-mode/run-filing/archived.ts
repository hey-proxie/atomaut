// @ts-check
/**
 * What the filing of a run's tickets does with a ticket that is archived (HEY-555): the tracker takes no relation to it, so each new ticket names it, with a link, in a section of its own at the end of its description. A section of its own, so that
 * nothing reads it as part of the Done-when or an After-merge list. Every other refusal is thrown, and fails the request.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { isTicketArchived } from "../missing-tickets/archived.ts";
import { log } from "../pool/pool-state.ts";
import type { Archived, Refused, RefusedByTicket, Write } from "./archived.types.ts";
import type { RelationsOf } from "./file.types.ts";

/** The heading of the section that names the archived tickets. */
const HEADING = "## Archived tickets";
const INTRO = "These tickets are archived, so the tracker takes no relation to them:";

/**
 * Record one ticket's blockers and related tickets, and answer those the tracker refused because a ticket is archived.
 * @param source the tracker
 * @param key the ticket
 * @param names what it is related to
 * @param names.blockers the keys that block it
 * @param names.related the keys it is related to
 */
export async function relateOne(source: TicketSource, key: string, { blockers, related }: RelationsOf): Promise<Refused[]> {
  const refused = blockers.length === 0 ? [] : await blockedBy(source, key, blockers);
  for (const other of related) {
    const archived = await refusalOfArchived(() => offering(source, "link").link(key, other, "related"));
    if (archived !== null) refused.push({ label: "Related to", key: other, error: archived });
  }
  return refused;
}

/**
 * The tracker with a feature the tickets need, which the filing found it to have before the first create.
 * @param source the tracker
 * @param feature the name of the feature
 * @throws when the tracker does not have it
 */
export function offering<Feature extends keyof TicketSource>(source: TicketSource, feature: Feature): Offering<TicketSource, Feature> {
  if (!hasFeatures(source, feature)) throw new Error(`this tracker has no ${feature}`);
  return source;
}

/** The `blockers` of `key`, asked together through `source`; when that is refused as archived, each alone, so one archived blocker does not cost the others. The tracker adds nothing it already has. */
async function blockedBy(source: TicketSource, key: string, blockers: readonly string[]): Promise<Refused[]> {
  const tracker = offering(source, "addBlockers");
  if ((await refusalOfArchived(() => tracker.addBlockers(key, blockers))) === null) return [];
  const refused: Refused[] = [];
  for (const blocker of blockers) {
    const archived = await refusalOfArchived(() => tracker.addBlockers(key, [blocker]));
    if (archived !== null) refused.push({ label: "Blocked by", key: blocker, error: archived });
  }
  return refused;
}

/** Run `write`: null when the tracker took it, the refusal when a ticket is archived. Every other failure is thrown. */
async function refusalOfArchived(write: Write): Promise<Error | null> {
  try {
    await write();
    return null;
  } catch (error) {
    if (!isTicketArchived(error)) throw error;
    return error;
  }
}

/**
 * Name, in the description of each new ticket, the archived tickets it could not be related to. A line already there is not written again, so a filing repeated after a restart names each once. A tracker that cannot edit a description
 * fails with its own refusal: a lost relation does not pass in silence.
 * @param source the tracker
 * @param refused the refused relations, by the new ticket's key
 */
export async function nameArchived(source: TicketSource, refused: RefusedByTicket): Promise<void> {
  for (const [key, relations] of refused) await nameOn(source, key, relations);
}

/** Name the `relations` refused of the ticket `key` in its description, through `source`, and say so. */
async function nameOn(source: TicketSource, key: string, relations: readonly Refused[]): Promise<void> {
  if (!hasFeatures(source, "updateTicketText")) throw relations[0].error;
  const ticket = await source.read(key);
  if (ticket === null) throw new Error(`${key} was filed, and the tracker does not hold it`);
  const description = await withArchivedSection(source, ticket.description, relations);
  if (description !== ticket.description) await source.updateTicketText(key, { description });
  const named = relations.map((relation) => relation.key);
  log(levelLine(saidOf(key, named), "info"));
}

/** The log's words for the `archived` tickets the description of `key` names. PURE. */
const saidOf = (key: string, archived: readonly string[]): string =>
  `board filing: ${key}: no relation is made to ${archived.join(", ")}, being archived, so its description names ${archived.length === 1 ? "it" : "them"}`;

/**
 * `description` with a line for each of the `archived` tickets in its {@link HEADING} section, which is added at the end when it is not there. A ticket the section already names under the same words is left, however the tracker rewrote its link.
 * @param source the tracker, which gives each ticket's address
 * @param description the ticket's text before the lines are added
 * @param archived the tickets to name, each with how the new ticket relates to it
 */
export async function withArchivedSection(source: TicketSource, description: string, archived: readonly Archived[]): Promise<string> {
  const [before, section, after] = splitAtSection(description);
  const missing = archived.filter((each) => !isNamed(section, each));
  if (missing.length === 0) return description;
  const lines: string[] = [];
  for (const each of missing) lines.push(await lineOf(source, each));
  const written = section === "" ? `${HEADING}\n\n${INTRO}\n\n${lines.join("\n")}` : `${section.trimEnd()}\n${lines.join("\n")}`;
  return [before.trimEnd(), written, after].filter((part) => part !== "").join("\n\n") + "\n";
}

/** The line that names the ticket `key` under the words `label`, with a link to it that `source` gives. */
async function lineOf(source: TicketSource, { label, key }: Archived): Promise<string> {
  const ticket = await source.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  return `- ${label} [${key}](${ticket.url})`;
}

/** What is before the archived section of `description`, the section, and what follows it. PURE. */
function splitAtSection(description: string): [before: string, section: string, after: string] {
  const start = description.search(new RegExp(String.raw`^${HEADING}\s*$`, "m"));
  if (start === -1) return [description, "", ""];
  const next = description.slice(start + HEADING.length).search(/^## /m);
  const end = next === -1 ? description.length : start + HEADING.length + next;
  return [description.slice(0, start), description.slice(start, end).trimEnd(), description.slice(end).trimEnd()];
}

/** Whether `section` has a line that relates the ticket `key` by `label`. PURE. */
const isNamed = (section: string, { label, key }: Archived): boolean => section.split("\n").some((line) => line.includes(`${label} `) && new RegExp(String.raw`\b${key}\b`).test(line));
