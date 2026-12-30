// @ts-check
/**
 * A tracker's answer as core reads it. A tracker of contract 1.17 or before answers `null` for no project summary and for nobody assigned, and a queue saved by an older release holds the same; the contract's records leave both out,
 * so `null` is turned into an absent field here, where the answer comes in, and no reader is told the two apart. PURE.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { TicketSource } from "../contracts/tracker.types.ts";
import type { ScopePage, Ticket } from "../contracts/tracker-records.types.ts";
import { hasFeatures } from "../has-features.ts";
import type { Offering } from "../has-features.types.ts";

/** The fields of a ticket a tracker may still answer as `null`. */
const ABSENT_WHEN_NULL = ["projectSummary", "assignee"] as const;

const ticketsAsAnswered = (tickets: readonly Ticket[]): readonly Ticket[] => tickets.map(ticketAsAnswered);

/**
 * `ticket` with each field it answered as `null` left out, the same object when it has none.
 * @param ticket the ticket as a tracker answered it, or as a queue holds it
 */
export function ticketAsAnswered(ticket: Ticket): Ticket {
  const unsaid = ABSENT_WHEN_NULL.filter((name) => ticket[name] === null);
  return unsaid.length === 0 ? ticket : withoutKeys(ticket, ...unsaid);
}

const pageAsAnswered = ({ tickets, next }: ScopePage): ScopePage => ({ tickets: ticketsAsAnswered(tickets), next });

/** What each tracker is read as, so that one tracker stays one object to every caller. */
const READ_AS = new WeakMap<TicketSource, TicketSource>();

/**
 * `plugin` with every ticket it answers read as {@link ticketAsAnswered} does, the same object each time it is asked for. An operation the plugin has not stays absent.
 * @param plugin the tracker plugin's source
 */
export function trackerAnswersRead(plugin: TicketSource): TicketSource {
  const read = READ_AS.get(plugin) ?? answersRead(plugin);
  READ_AS.set(plugin, read);
  return read;
}

/** The members of `plugin`, those that answer tickets reading them as answered. */
function answersRead(plugin: TicketSource): TicketSource {
  const source = membersOf(plugin) as unknown as TicketSource;
  const assigned = async () => ticketsAsAnswered(await source.assigned());
  const read = async (key: string) => {
    const ticket = await source.read(key);
    return ticket === null ? null : ticketAsAnswered(ticket);
  };
  return { ...source, assigned, read, ...pagesRead(source), ...listsRead(source) };
}

/** The paged reads `source` has, their tickets read as answered. */
function pagesRead(source: TicketSource): Partial<Pick<TicketSource, "scoped" | "projectPage">> {
  return { ...(hasFeatures(source, "scoped") && { scoped: scopedRead(source) }), ...(hasFeatures(source, "projectPage") && { projectPage: projectPageRead(source) }) };
}

const scopedRead = (source: Offering<TicketSource, "scoped">): Required<TicketSource>["scoped"] => async (scope, after) => pageAsAnswered(await source.scoped(scope, after));

const projectPageRead = (source: Offering<TicketSource, "projectPage">): Required<TicketSource>["projectPage"] => async (project, after) => pageAsAnswered(await source.projectPage(project, after));

/** The listing reads `source` has, their tickets read as answered. */
function listsRead(source: TicketSource): Partial<Pick<TicketSource, "search" | "labelled">> {
  return { ...(hasFeatures(source, "search") && { search: searchRead(source) }), ...(hasFeatures(source, "labelled") && { labelled: labelledRead(source) }) };
}

const searchRead = (source: Offering<TicketSource, "search">): Required<TicketSource>["search"] => async (text, options) => ticketsAsAnswered(await source.search(text, options));

const labelledRead = (source: Offering<TicketSource, "labelled">): Required<TicketSource>["labelled"] => async (label) => ticketsAsAnswered(await source.labelled(label));

/** Every member of the plugin's `source` and of its prototypes, each operation called on `source` itself, so a tracker written as a class works as one written as an object does. */
function membersOf(source: object): Readonly<Record<string, unknown>> {
  return Object.fromEntries(memberNames(source).map((name) => [name, calledOn(source, Reflect.get(source, name))]));
}

/** The names of the members of one `level` of an object and of each prototype above it, short of the one every object has. */
function memberNames(level: object): readonly string[] {
  const above = Object.getPrototypeOf(level) as object | null;
  const inherited = above === null || above === Object.prototype ? [] : memberNames(above);
  return [...inherited, ...Object.getOwnPropertyNames(level).filter((name) => name !== "constructor")];
}

const calledOn = (source: object, member: unknown): unknown => (typeof member === "function" ? member.bind(source) : member);
