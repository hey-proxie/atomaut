/** The types of tier-and-route-of-rows.ts. */
import type { routeEngineer, Routed } from "../../routes/engineer-route-program.ts";
import type { RouteKey } from "./spawn-claimability-and-refusals.types.ts";

/** A row as the tier and agent checks read it: its labels, its body, and its title when it has one. */
export type RowForTier = { labels: string[]; body: string; title?: string };

/** The reader of one row, by its number and its tracker's key, which is empty for the project's own tracker. */
export type RowReader = (row: number, key?: string) => RowForTier;

/** The seams of the worker profile of a claimed row: the row reader, the Haiku trial's switch, and the routes resolved for the tick. */
export type TierOfRowOptions = { readRow: RowReader; switchPath?: string; routes?: ReadonlyMap<RouteKey, Routed> };

/** The seams of the one-shot lanes: whether a lane is on, and the reader of a row. */
export type OneShotLanesOptions = { enabled?: () => boolean; readRow?: RowReader };

/** A start order a one-shot lane takes its row from. */
export type LaneOrder = { session: string; cause?: string; causeKey: string; };

/** The seams the routes of the start orders are resolved through. */
export type RoutesForStartsOptions = { host: Parameters<typeof routeEngineer>[1]["host"]; ledgerPath: string; readRow?: RowReader; route?: typeof routeEngineer; projectDir?: string; switchPath?: string; };

/** What a route of a start is asked with: the row reader, the router, and the router's dependencies. */
export type StartRouting = { readRow: RowReader; route: typeof routeEngineer; deps: Parameters<typeof routeEngineer>[1] };
