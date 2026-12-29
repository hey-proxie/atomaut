/**
 * a11ign/a11ign#3514 (slice 7 of #3494): `trace --map` -- THE ACROSS-ROWS PROCESS MAP. A directly-follows graph of the merged rows' phases, as ONE self-contained HTML page:
 * the picture of #3513's numbers.
 *
 * A PURE FUNCTION over what the store holds, like `aggregate/`: it opens no file and calls no `gh`. `processMap` builds the model from the store's events and the merged pull
 * requests; `renderMap` writes the page; `buildMap` is both. The page has no script, no stylesheet link and no URL: the SVG is inline, and the table under it says everything the
 * picture does, so a reader who cannot see the colours loses nothing.
 *
 * NEVER ZERO FOR UNKNOWN. A phase with no priced turn prints `n/a`, a figure with an unpriced turn in it is a FLOOR (`>=`), and a row with no turn in the store has no dollars.
 */
import { mergedRows } from "../../readings/wakes-per-row.ts";
import { weekStart } from "../aggregate/tallies.ts";
import type { TraceEvent } from "../store.ts";
import type { MapFilter, MapInput, MapPageInput } from "./map.types.ts";
import { modelOf } from "./map/across-rows.ts";
import { indexEvents, keysOf } from "./map/event-index.ts";
import { renderMap } from "./map/page.ts";
import { rowPath } from "./map/row-path.ts";
import type { MergedEntry } from "./map/row-path.types.ts";

/** The page of `input` (the store's events and what `processMap` reads), as of `generatedAt`. */
export function buildMap({ generatedAt, ...input }: MapPageInput) {
  return renderMap(processMap(input), { generatedAt });
}

/**
 * The model of the map: nodes, edges and loops over the rows the filters keep. `events`, `pulls` and `rowRepo` are the store's; `window` bounds the merged rows, and `filter` keeps some of them.
 */
export function processMap({ events, pulls, rowRepo, window, filter = {} }: MapInput) {
  const keys = keysOf(pulls, rowRepo);
  const index = indexEvents(events, keys);
  const population = mergedRows(pulls, window, rowRepo);
  const chosen = population.filter((entry) => kept(entry, filter, index.wakes));
  return modelOf({ window, filter, population, chosen, index, rows: chosen.map((entry) => rowPath({ entry, keys, index })) });
}

function kept(entry: MergedEntry, filter: MapFilter, wakes: Map<number, TraceEvent[]>) {
  if (filter.repo !== undefined && entry.repo !== filter.repo && entry.repo.split("/", 2)[1] !== filter.repo) return false;
  if (filter.week !== undefined && weekStart(entry.mergedAt) !== filter.week) return false;
  return filter.cause === undefined || (wakes.get(entry.row) ?? []).some((wake) => wake.cause === filter.cause);
}
