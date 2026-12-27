import type { ServedRecord } from "../../readings/serve-by-run.types.ts";
import type { AccountLimit } from "../../accounts/account-limit.ts";
import type { OrchestratorOneShot } from "../../sessions/orchestrator-one-shot.types.ts";
import type { CeoOneShot } from "../../sessions/ceo-one-shot.types.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import type { LaunchFacts, ClaimedRow } from "../../ticket-mode/seat-prompt/delivered-text.types.ts";
import type { OrderClock } from "../../ticket-mode/seat-prompt/order-clock.types.ts";
import type { ClaimOrders, HostLoad } from "../fyi-delivery-and-limits.types.ts";
import type { ClaimRefused, SpawnClaimer, ToolchainGate } from "../pull-request-spawn-orders/spawn-seams.types.ts";
import type { ReviewerDependencies } from "../reviewer-tokens-and-checkouts.types.ts";
import type { startBudgetOf } from "../pull-request-spawn-orders/start-budget.ts";
import type { CommandRunner, LiveAgent } from "../index.types.ts";

/** The record of a delivery to a cause: the recipient when it was not the addressed seat, whether a clear was withheld, and the time. */
export type RecordDelivery = { recipient?: string; noClear?: boolean; at?: number };

/** `deliver`'s options: the seams a caller may replace, on top of the reviewer's own. */
export type DeliverDependencies = {
  run?: CommandRunner; record?: (key: string, delivery?: RecordDelivery) => void;
  /** agent-org#1392: writes the RESET that ends a capped cause's run when its absent seat is started again (see `isAbsentReviewerSeat`). */
  endRun?: (causeKey: string, at: number) => void;
  /** agent-org#1307: the account's pause for this tick; while it holds, no Claude seat is started, claimed for or prompted, and no `claude -p` run is served. */
  accountPause?: AccountLimit;
  serve?: (order: { causeKey: string }) => ServedRecord | null;
  counts?: Map<string, number>; ineligibleReason?: (label: string) => string | null;
  env?: Record<string, string>; registerSpawn?: (role: string) => void; drained?: readonly string[];
  claimable?: (order: { causeKey: string; startFresh?: boolean }) => string | null; claimer?: SpawnClaimer; claimRefused?: ClaimRefused; oneShot?: OrchestratorOneShot; ceoOneShot?: CeoOneShot;
  memory?: () => string | null; hostLoad?: () => HostLoad; launch?: LaunchFacts; unavailable?: (label: string) => string | null;
  /** HEY-103: the herdr session a STANDING seat is cleared and prompted in, `org` by default. A process this call starts is started, and polled, in `org`. */
  session?: string;
  sleep?: (ms: number) => void; contextRoot?: string; clock?: OrderClock;
  relane?: { deferredSince: Map<string, number>; now: number }; goneSeats?: ReadonlyMap<string, string>; now?: () => number;
  claimOrders?: ClaimOrders; toolchain?: ToolchainGate;
  /** agent-org#1348: keeps each live reviewer's token past its margin, every tick; returns the reason each refresh failed, labelled. */
  reviewerRefresh?: (live: LiveAgent[]) => string[];
} & Partial<ReviewerDependencies>;

/** One order a tick delivers: the session and cause it names, the prompt typed to the seat, and what a resume, an outage or a fresh start carries with it. */
export type GateOrder = { session: string; causeKey: string; prompt: string; cause?: string; title?: string; replaces?: { branch: string }[]; resume?: boolean; outageNow?: boolean; startFresh?: boolean; briefRole?: string; trust?: ReviewTrust };

/** A placed target: the label it takes, the profile a started process runs under, the row it claimed, and the workspace, reviewer or order it carries. */
export type RoutedTarget = { label: string; profile?: { kind: string; model: string; effort: string }; claimed?: ClaimedRow; workspace?: string; reviewer?: true; order?: { prompt: string } };

/** A placed target as the claim-orders record reads it: its label, the profile it started under, and the row it claimed. */
export type LandedTarget = { label: string; profile?: { model?: string }; claimed?: ClaimedRow };

/** The identity of a gate order as the claim-orders record names it. */
export type OrderIdentity = { session: string; cause?: string; causeKey: string };

/** A numbered repeat order to a live worker's claim: the claim, its number, and whether it is sent on to the escalation seat. */
export type Continuation = { claim: string; number: number; escalated: boolean };

/** What a standing seat's context reads before its prompt: the action taken, the note it carries, and whether the order is typed without a clear. */
export type ClearedContext = { action: string; note: string | null; noClear: boolean };

/** One order as the gate's caps and the tick's continuations leave it: the order to route, its numbered continuation, and whether its absent seat restarts it. */
export type RoutedOrder = { order: GateOrder; continuation: Continuation | null; restart: boolean };

/** A seat's live entry in the tick: its label and status. */
export type LiveSeat = LiveAgent;

/** Everything one tick's deliveries share: the buckets each outcome is said in, the seats and the spawned count as the tick moves them, and the seams the delivery is typed through. */
export type DeliveryState = {
  sent: string[]; refused: string[]; settled: string[]; stuck: string[]; outaged: string[];
  gone: Map<string, string>; live: LiveSeat[]; spawned: number;
  roster: string[]; agents: LiveSeat[]; spawnRun: CommandRunner; starts: ReturnType<typeof startBudgetOf>;
  run: CommandRunner; now: () => number;
} & DeliverDependencies;

/** The pieces one order's delivery needs: the order and the gate order it came from, the target, the continuation, the restart, the cleared context, and the tick. */
export type DeliveryTail = { order: GateOrder; gateOrder: GateOrder; target: RoutedTarget; continuation: Continuation | null; restart: boolean; cleared: ClearedContext; state: DeliveryState };

/** What `deliver` gives back: what was sent, refused, stuck, outaged and settled, the seats found gone, and the reviewer tokens that failed to refresh. */
export type DeliverResult = { sent: string[]; refused: string[]; stuck: string[]; outaged: string[]; settled: string[]; goneSeats: Map<string, string>; tokenFailures: string[] };

/** The tick's seats and roster, as `deliver` is given them. */
export type DeliverySeats = { agents: LiveSeat[]; roster: string[] };

/** A refused order and the seat it was refused on, with the tick's state. */
export type RefusedSeat = { order: GateOrder; label: string; refusal: string; state: DeliveryState };

/** The claim-orders note of a delivery that landed: the gate order, the target, its continuation, and the ledger time. */
export type LandedNote = { gateOrder: OrderIdentity; target: LandedTarget; continuation: Pick<Continuation, "claim" | "number"> | null; at: number };

/** The continuation note written to the claim-orders record. */
export type ContinuationNote = { claimOrders: ClaimOrders; gateOrder: OrderIdentity; label: string; continuation: Pick<Continuation, "claim" | "number">; at: number };

/** The arm note written to the claim-orders record for a worker this delivery started. */
export type ArmNote = { claimOrders: ClaimOrders; label: string; claimed: ClaimedRow; model?: string; at: number };

/** The seats a refusal may take out of the tick: the live seats, the seats found gone, the seat's label and herdr's words. */
export type GoneSeatInput = { live: LiveSeat[]; gone: Map<string, string>; label: string; refusal: string };
