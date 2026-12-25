import type { Scope as TickScope } from "../events/event-queue.ts";
import type { Pacing } from "./pacing.types.ts";
import type { Scope } from "./vocabulary.ts";

/** The facts an event gate is decided from: the flag, the host's declaration, the event queue's named scopes (`null`: none, so read all), the memory and the clock. */
export type GateFacts = { on: boolean; webhook: boolean; tickScopesPath: string | undefined; memoryPath: string; nowMs: number; };

/** What an event gate says a tick may read: the repositories it named and the memory of each one's last whole read. */
export type EventGate = { named: readonly TickScope[]; lastReadAt: Readonly<Record<string, number>>; nowMs: number; };

/** Whether this host declares webhook events. */
export type WebhookDeclaration = () => boolean;

/** The options of `otherScopesForTick`: the repositories the tick could read, how it is paced, and the event gate's facts. */
export type OtherScopesForTickInput = { scopes: readonly Scope[]; pacing: Pick<Pacing, "belowFloor">; facts?: GateFacts };

/** The options of `eventUnreadForTick`: who is asking, about which repositories, and the event gate's facts. */
export type EventUnreadInput = { run: object; scopes: readonly Scope[]; facts?: GateFacts };

/** The answer for each lane of a read when it is skipped: `null` for every lane of `T`. */
export type NullLanes<T> = { [K in keyof T]: null };

/** The options of `primaryLanes`: the primary's lane read, the answer when it is skipped, and the event gate's facts. */
export type PrimaryLanesInput<T> = { read: () => T; skipped: NullLanes<T>; facts?: GateFacts };

/** One repository's scope with the lanes read for it, as `rememberOtherScopesRead` takes them. */
export type RememberedRead = { scope: Scope; read: { prs: unknown; readyRows: unknown; promotableRows: unknown; chairmanBlocked: unknown; openRows: unknown; }; };
