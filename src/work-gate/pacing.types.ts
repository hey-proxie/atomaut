import type { CanaryState } from "../org-health/fleet-build-readings.ts";
import type { Scope as TickScope } from "../events/event-queue.ts";
import type { Scope } from "./vocabulary.ts";

/** Reads the machinery canary state: the state, or a throw when it cannot be read. */
export type CanaryStateReader = () => CanaryState;

/** `paced`: below the reserve, `orgHealth` is skipped. `belowFloor`: below {@link GRAPHQL_FLOOR} as well, the other repositories' lanes are skipped
 * (so `belowFloor` implies `paced`). The two are separate because the chairman's order is `orgHealth` first and the other repositories only later.
 */
export type Pacing = { paced: boolean; belowFloor: boolean; remaining: number | null; };

/** The options of `pacedUnread`: whether the declaration has other repositories at all. */
export type PacedUnreadOptions = { others: boolean; };

/** The options of the primary's reads: whether the primary's tracker lanes were read this tick. */
export type PrimaryReadOptions = { primaryRead: boolean; };

/** The primary's lanes once read: the promotable rows, the chairman-blocked rows and the open rows, each `null` when refused. */
export type PrimaryLanes = { promotableRows: unknown; chairmanBlocked: unknown; openRowsRead: unknown; };

/** The options of `scopesToRead`: every other repository's scope, the repositories the event queue named, each one's last whole read, and the clock. */
export type ScopesToReadOptions = { scopes: readonly Scope[]; named: readonly TickScope[] | null; lastReadAt: Readonly<Record<string, number>>; nowMs: number; };

/** The options of `rememberOtherScopes`: the memory file, the keys of the repositories read, and the time they were read. */
export type RememberOtherScopesOptions = { path: string; keys: readonly string[]; nowMs: number; };

/** What the memory file of the other repositories' last whole reads holds, before it is checked. */
export type ReadAtMsFile = { version?: unknown; readAtMs?: unknown };
