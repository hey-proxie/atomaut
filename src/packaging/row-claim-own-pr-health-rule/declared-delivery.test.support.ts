/** The fixtures the tests of `declared-delivery.test.ts` share with the tests moved out of it. */

import { lookupHeldRows } from "../../row-claim/held-row/own-pr-health-rule/held-row-facts.ts";
import type { CrossReference, FleetOptions } from "./declared-delivery.types.ts";
import { dependenciesOf,fakeWorld, heldRow, pullOf } from "./own-pr-health-fixture.ts";

/**
 * What the timeline answers for a pull request that cross-references a row: its number, state and body. An issue cross-reference arrives as `{}`, since it matches no inline fragment.
 * @param pr the cross-referencing pull request as the timeline answers it
 * @param pr.number its number
 * @param pr.state its state
 * @param pr.body its body
 */
export const crossRef = (pr: CrossReference) => ({ number: pr.number, state: pr.state, body: pr.body });

/**
 * A row whose done-when a merge cannot satisfy, such as a host install or a fleet deploy, has a pull request that must say `Closes: none`, so a declared delivery is what clears it.
 * A declared delivery clears a row only when its pull request changes a path the row's Region declares, because a declaration alone is a claim its author wrote.
 * A declaration counts only as a line of its own, since a cross-reference also matches a prose mention.
 */
export const delivered = { state: "OPEN" as const, proposesRegionPath: true };

/**
 * The world `lookupHeldRows` drives: `worker-capture` holds row 2000 with `region`, a pull request that closes it in `closingPr` (if any), and the timeline and files the delivery lookup reads. A row already cleared by `Closes:` asks no delivery lookup, because a cleared row cannot be cleared harder. A failed delivery lookup leaves its row in build rather than inconclusive, since that lookup can only clear a row.
 * @param options the fixture: the row's Region, its closing pull request's state, the timeline and the files
 * @param options.closingPr the state of the pull request that closes row 2000, when there is one
 * @param options.region the row's Region section text
 * @param options.timelineNodes the cross-references the timeline returns
 * @param options.filePaths the changed paths of each pull request, keyed by its number
 */
export const fleet = (options: FleetOptions) => {
  const { closingPr, region, timelineNodes = [], filePaths = {} } = options;
  const filePathEntries = Object.entries(filePaths);
  const world = fakeWorld();
  heldRow({ world, session: "worker-capture", number: 2000, over: { body: `## Region\n\n${region}\n` } });
  if (closingPr) pullOf(world, 2011, { state: closingPr, closes: [2000], headRefOid: "abc" });
  world.rules.crossReferences.set(`${world.repo}#2000`, timelineNodes);
  for (const [number, files] of filePathEntries) pullOf(world, Number(number), { files });
  const seen = () => world.calls.map((call) => call.split(" ", 1)[0]);
  return { world, seen, rows: lookupHeldRows("worker-capture", 2026, dependenciesOf(world)) };
};
