/**
 * The tracker's reads beyond the lists: whose key this is, who holds the open tickets, and which of the Assignee row and the Pick view the tracker can widen.
 */
import type { Assignee, People, TicketSource } from "../ticket-source/source.ts";
import type { TicketSettings } from "../settings/settings.ts";
import { joinedReading } from "../outside-calls/tracker-wait.ts";

/** How long a reading of who holds the open tickets stands. */
const PEOPLE_FRESH_MS = 300_000;

/**
 * What the tracker is asked for beyond the lists: whose key this is, who holds the open tickets, whether the Assignee row reads scopes one at a time, whether the Pick view is narrowed to
 * a project it reads on demand (A11-378), and whether a person can search the whole workspace's open tickets.
 */
export type TrackerReads = Readonly<{ whoAmI: () => Promise<Assignee | null>; whoHolds: () => Promise<People>; scopesOnDemand: () => boolean; projectsOnDemand: () => boolean; searchable: () => boolean }>;

/**
 * The tracker's other reads over `source`, read with the `settings`' pick, each kept as long as it stands. Made once per board.
 */
export function trackerReads(source: TicketSource, settings: Pick<TicketSettings, "pick">): TrackerReads {
  return { ...whoAmIReads(source), ...peopleReadsOf(source), ...scopeCapabilitiesOf(source, settings) };
}

/**
 * The person whose key this is, read from `source`'s `me` once and kept for the life of the instance. A failure is null and is asked again on the next config read,
 * so a tracker that is down at start-up does not hide the Assignee filter for ever. A source without `me` has no one to name.
 */
function whoAmIReads(source: TicketSource): Pick<TrackerReads, "whoAmI"> {
  let viewer: Assignee | null = null;
  return {
    async whoAmI() {
      if (viewer === null && source.me !== undefined) viewer = await source.me().catch(() => null);
      return viewer;
    },
  };
}

/**
 * Who holds the open tickets, read from `source`'s `people` once in a while: it takes about 12 s on a workspace of 7,000 tickets. Asked again after PEOPLE_FRESH_MS, and never twice at once.
 * A caller that joins a reading under way waits on the tracker too, though the call was made for the first (HEY-402).
 */
function peopleReadsOf(source: TicketSource): Pick<TrackerReads, "whoHolds"> {
  let people: { at: number; value: People } | null = null;
  let peopleReading: Promise<People> | null = null;
  return {
    async whoHolds() {
      if (people !== null && Date.now() - people.at < PEOPLE_FRESH_MS) return people.value;
      if (peopleReading !== null) return joinedReading(peopleReading);
      peopleReading = source.people!().then((value) => { people = { at: Date.now(), value }; return value; }).finally(() => { peopleReading = null; });
      return peopleReading;
    },
  };
}

/**
 * Whether the Assignee row can reach tickets beyond the key's own, one scope at a time: the default list is the key's own, and `source` can read the rest. Never where the Pick view
 * reads a project at a time instead (A11-378): a scope such as Anyone is every open ticket of the workspace, and the project picker is what widens the list there. Whether the Pick view
 * offers `source`'s projects and reads the one picked, a page at a time (A11-378), and whether the Pick view's search reaches the whole workspace's open tickets (A11-378), are answered
 * from `source` and `settings`' pick the same way.
 */
function scopeCapabilitiesOf(source: TicketSource, settings: Pick<TicketSettings, "pick">): Pick<TrackerReads, "scopesOnDemand" | "projectsOnDemand" | "searchable"> {
  return {
    scopesOnDemand: () => settings.pick === "assigned" && source.people !== undefined && source.scoped !== undefined && !projectsOnDemand(source, settings),
    projectsOnDemand: () => projectsOnDemand(source, settings),
    searchable: () => source.search !== undefined,
  };
}

/** Whether the Pick view reads a project at a time (A11-378): `settings`' pick keeps the key's own list, and `source` lists its projects and reads one. */
const projectsOnDemand = (source: TicketSource, settings: Pick<TicketSettings, "pick">): boolean =>
  settings.pick === "assigned" && source.projects !== undefined && source.projectPage !== undefined;
