// @ts-check
/** What a scenario left behind, read from its fixture's queue and fakes, for {@link brokenInvariants}. */
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { herdrName } from "../pool/pool.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { FixtureInstance } from "./fixture-instance.ts";
import type { Observed, ObservedRun } from "./invariants.types.ts";

/**
 * What `fixture` holds after a scenario that queued `queued`.
 * @param fixture the fixture instance the scenario ran on
 * @param queued the tickets it queued
 */
export function observedOf(fixture: FixtureInstance, queued: readonly string[]): Observed {
  const { entries } = fixture.queue();
  const runs = entries.map((entry) => observedRun(entry, entries));
  return { queued, runs, writes: fixture.writes, ...claimsOf(fixture, queued), commits: fixture.commits(), pulls: fixture.pulls.opened(), outcomes: fixture.outcomes };
}

/**
 * The workspaces of the fixture's herdr, each under its ticket rather than its label.
 * @param fixture the fixture instance
 * @param fixture.herdr its herdr
 * @param queued the tickets it queued
 */
function claimsOf({ herdr }: FixtureInstance, queued: readonly string[]): Pick<Observed, "doubled" | "workspaces"> {
  const keyOfLabel = new Map(queued.map((key) => [herdrName(key), key]));
  const keyOf = (label: string): string => keyOfLabel.get(label) ?? label;
  return { doubled: herdr.doubled().map(keyOf), workspaces: herdr.openWorkspaces().map(({ id, label }) => ({ id, key: keyOf(label) })) };
}

function observedRun(entry: Entry, entries: readonly Entry[]): ObservedRun {
  const pulls = pullsOf({ outcome: entry.outcome, review: entry.review, opened: entry.opened }).map(({ url }) => url);
  return { key: entry.ticket.key, status: runStatus(entry, entries), isOver: entry.phase === "finished" && !isParked(entry), pulls };
}
