// @ts-check
import type { Assignee, People } from "../../plugins/contracts/tracker-records.types.ts";

/**
 * What the tracker is asked for beyond the lists: whose key this is, who holds the open tickets, whether the Assignee row reads scopes one at a time, whether the Pick view is narrowed to
 * a project it reads on demand (A11-378), and whether a person can search the whole workspace's open tickets.
 */
export type TrackerReads = Readonly<{ whoAmI: () => Promise<Assignee | null>; whoHolds: () => Promise<People>; scopesOnDemand: () => boolean; isProjectsOnDemand: () => boolean; searchable: () => boolean }>;

/** A reading of who holds the open tickets, and when it was read. */
export type TimedPeople = { at: number; value: People };

/** A read of who holds the open tickets. */
export type PeopleRead = () => Promise<People>;

/** Who holds the open tickets as last read, and the reading in flight, if one is. */
export type PeopleCache = { people: TimedPeople | null; reading: Promise<TimedPeople> | null };

/** A reading that holds its answer as `value`. */
export type HasValue = { value: unknown };
