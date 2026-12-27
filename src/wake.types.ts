import type { escalateStuck } from "./wake/merge-queue-wait/stuck-escalation.ts";
import type { deliver } from "./wake/fyi-queue/order-delivery.ts";
import type { ridingGateOrders } from "./wake/fyi-queue/fyi-drops-and-riding.ts";
import type { routeOrders } from "./routes/triage-route-program.ts";
import type { deliverHandoffs, sparePathsFrom } from "./wake/session-endings.ts";
import type { RouteKey } from "./wake/release-line-and-seats/spawn-claimability-and-refusals.types.ts";
import type { spawnClaimer } from "./wake/release-line-and-seats/claim-spawner.ts";
import type { Routed } from "./routes/engineer-route-program.ts";
import type { AccountLimit } from "./accounts/account-limit.ts";
import type { GateTick, HandoffsTick, QueuedTick, ReadyTick, ReviewerTick, RoutedTick, TickPaths, WithStalls } from "./wake.ts";

/** A seat a one-shot lane started, which may carry the brief role it was given. */
export type BriefedSeat = { briefRole?: string };

/** The seams an escalation is given: the herdr runner and the function that asks the session. */
export type EscalationSeams = { run: (arguments_: string[]) => string; ask: NonNullable<Parameters<typeof escalateStuck>[1]>["ask"] };
/** The options a delivery takes beyond its orders and roster. */
export type DeliverOptions = NonNullable<Parameters<typeof deliver>[2]>;
/** The parts of one wake tick, as the tick wires them together. */
export type TickWiring = { paths: TickPaths; gate: GateTick; handoffs: HandoffsTick; routed: RoutedTick; ready: ReadyTick; reviewer: ReviewerTick };
/** What the deliver-now step is given: the tick's paths, agents, queued work and gate reading. */
export type DeliverNowInput = { paths: TickPaths; agents: GateTick["agents"]; queued: QueuedTick; gate: GateTick };
/** What the route step is given: the tick's paths, the digest file, the FYIs, the stall orders and the count of orders. */
export type RouteTickInput = { paths: TickPaths; digestFile: string; fyis: QueuedTick["fyis"]; withStalls: WithStalls; ordersCount: number };
/** What the ready step is given: the tick's paths, the routed to-do list and the account pause. */
export type ReadyOrdersInput = { paths: TickPaths; todo: RoutedTick["todo"]; accountPause: GateTick["accountPause"] };
/** The wiring a delivery's spawning reads: the ledger path, the spares and drained state, and the unavailable reason. */
export type DeliverySpawningWiring = { paths: Pick<TickPaths, "ledgerPath">; ready: Pick<ReadyTick, "spares" | "drained">; handoffs: Pick<HandoffsTick, "unavailable"> };
/** The options an order is sent with: its recipient, whether to clear first, and the instant it is sent at. */
export type OrderSendOptions = { recipient?: string; noClear?: boolean; at?: number };
/** The scope of queued work: the roster, the ledger and queue paths, and the account pause that holds, if any. */
export type QueuedWorkScope = { roster: string[]; ledgerPath: string; queuePath: string; accountPause: AccountLimit | null };
/** The files a tick decides by: the ledger and the digest. */
export type TickFiles = { ledgerPath: string; digestFile: string };
/** What the tick's finish step is given: the handed and refused work, the stuck and outaged causes, and the escalation seams. */
export type FinishTickInput = { handed: ReturnType<typeof deliverHandoffs>; sent: string[]; gateRefused: string[]; stuck: string[]; outaged: string[]; ledgerPath: string; unavailable: (label: string) => string | null; settled?: string[]; seams?: EscalationSeams };
/** What an escalation of stuck causes is given: the ledger path, the unavailable reason per label, and the seams. */
export type EscalationInput = { ledgerPath: string; unavailable: (label: string) => string | null; seams?: EscalationSeams };
/** A function that writes one line of the log. */
export type LogLine = (line: string) => void;
/** The facts of a re-laned tick: when each deferred key was first deferred, and the instant now. */
export type RelaneFacts = { deferredSince: Map<string, number>; now: number };
/** What the claimer is made from: the spares, the ledger, the host layout, the routes and how it runs commands. */
export type ClaimerInput = { spares: ReturnType<typeof sparePathsFrom>; ledgerPath: string; hostLayout: TickPaths["hostLayout"]; routes: ReadonlyMap<RouteKey, Routed>; exec?: NonNullable<Parameters<typeof spawnClaimer>[0]>["exec"] };
/** One order a route may send, by its session, cause key and prompt, and whether it resumes. */
export type RouteCandidate = { session: string; causeKey: string; prompt: string; resume?: boolean };
/** What the routed to-do step is given: the candidates, the sessions it owns, the held FYIs, the digest file and the facts. */
export type RoutedTodoInput = { candidates: RouteCandidate[]; own: ReadonlySet<string>; heldFyis: Parameters<typeof ridingGateOrders>[1]; digestFile: string; facts: Parameters<typeof routeOrders>[1]["facts"] };

/** Reads what the gate printed on stdin, as text. */
export type ReadStdin = () => string;
