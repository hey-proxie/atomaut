/**
 * The tracker's reads beyond the lists: whose key this is, who holds the open tickets, and which of the Assignee row and the Pick view the tracker can widen.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Assignee } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { joinedReading } from "../outside-calls/tracker-wait.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { HasValue, PeopleCache, PeopleRead, TimedPeople, TrackerReads } from "./tracker-reads.types.ts";

/** How long a reading of who holds the open tickets stands. */
const PEOPLE_FRESH_MS = 300_000;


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
      if (viewer === null && hasFeatures(source, "me")) {
        const read = await attemptAsync(() => source.me());
        viewer = read.ok ? read.value : null;
      }
      return viewer;
    },
  };
}

/**
 * Who holds the open tickets, read from `source`'s `people` once in a while: it takes about 12 s on a workspace of 7,000 tickets. Asked again after PEOPLE_FRESH_MS, and never twice at once.
 * A caller that joins a reading under way waits on the tracker too, though the call was made for the first (HEY-402).
 */
function peopleReadsOf(source: TicketSource): Pick<TrackerReads, "whoHolds"> {
  return { whoHolds: cachedPeopleRead(source) };
}

/** A reader of who holds the open tickets from `source`: kept for PEOPLE_FRESH_MS, and never read twice at once. */
function cachedPeopleRead(source: TicketSource): PeopleRead {
  const cache: PeopleCache = { people: null, reading: null };
  return async () => {
    if (cache.people !== null && Date.now() - cache.people.at < PEOPLE_FRESH_MS) return cache.people.value;
    if (cache.reading !== null) return joinedValueOf(cache.reading);
    const pending = (cache.reading = readPeople(source));
    const read = await attemptAsync(() => pending);
    if (cache.reading === pending) cache.reading = null;
    if (!read.ok) throw read.error;
    return (cache.people = read.value).value;
  };
}

/**
 * The value of a people reading that a caller joins, once it has settled.
 * @param reading the reading to join
 */
async function joinedValueOf<T extends HasValue>(reading: Promise<T>): Promise<T["value"]> {
  const { value } = await joinedReading(reading);
  return value;
}

/** Reads who holds the open tickets from `source`, and when. THROWS for a tracker that cannot say, which the route never asks ({@link scopeCapabilitiesOf}). */
async function readPeople(source: TicketSource): Promise<TimedPeople> {
  if (!hasFeatures(source, "people")) throw new Error("this tracker does not say who holds the open tickets");
  const value = await source.people();
  return { at: Date.now(), value };
}

/**
 * Whether the Assignee row can reach tickets beyond the key's own, one scope at a time: the default list is the key's own, and `source` can read the rest. Never where the Pick view
 * reads a project at a time instead (A11-378): a scope such as Anyone is every open ticket of the workspace, and the project picker is what widens the list there. Whether the Pick view
 * offers `source`'s projects and reads the one picked, a page at a time (A11-378), and whether the Pick view's search reaches the whole workspace's open tickets (A11-378), are answered
 * from `source` and `settings`' pick the same way.
 */
function scopeCapabilitiesOf(source: TicketSource, settings: Pick<TicketSettings, "pick">): Pick<TrackerReads, "scopesOnDemand" | "isProjectsOnDemand" | "searchable"> {
  return {
    scopesOnDemand: () => settings.pick === "assigned" && source.people !== undefined && source.scoped !== undefined && !isProjectsOnDemand(source, settings),
    isProjectsOnDemand: () => isProjectsOnDemand(source, settings),
    searchable: () => source.search !== undefined,
  };
}

/** Whether the Pick view reads a project at a time (A11-378): `settings`' pick keeps the key's own list, and `source` lists its projects and reads one. */
const isProjectsOnDemand = (source: TicketSource, settings: Pick<TicketSettings, "pick">): boolean =>
  settings.pick === "assigned" && source.projects !== undefined && source.projectPage !== undefined;
