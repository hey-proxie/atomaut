import type { triageOrder } from "./triage-provider.ts";
import type { Label, Said, Triage, TriageDeps as TriageDependencies } from "./triage-provider.types.ts";

/** `startFresh` is the gate's own mark of a row the chairman prioritised (#4524): the one structured chairman direction an order carries. */
export type GateOrder = { session: string; causeKey: string; prompt: string; cause?: string; resume?: boolean; decision?: boolean; startFresh?: boolean };
/** What was decided about one asked order: the ledger line the row calls `triage: { route, via, confidence }`. `reason` is carried when `via` is `none`: why nobody answered (a key that could not be read, a refusal, a timeout), which the outage cannot otherwise be diagnosed from. */
export type Routing = { route: Label; via: Triage["via"]; confidence?: number; reason?: string };
/** An order held for the digest: all that is needed to deliver it later, and what the provider said. */
export type Held = { at: number; causeKey: string; session: string; prompt: string; triage: Routing };
/** Every asked order, held or not -- the list the measurement reads. `answers` are the values composed into the route; `said` is what the provider answered to each question before any floor, so a floor can be tuned from a replay. */
export type Asked = { at: number; causeKey: string; session: string; triage: Routing; held: boolean; answers?: Record<string, string>; said?: Record<string, Said> };
/** What came of a held order: it was offered again after its delivery. `proxy` says what that does and does not show. */
export type Outcome = { at: number; causeKey: string; session: string; deliveredAt: number; "needed-action": true; proxy: string };
/** One line of the digest log: an asked order, a delivery of held items, or an outcome. */
export type DigestLine = { asked: Asked; prompt?: string } | { delivered: string[]; at: number; carrier: string } | { outcome: Outcome };
/** The log folded once: what is held, when each held order was last delivered (by seat and cause), and which deliveries already have an outcome line. */
export type Folded = { pending: Held[]; deliveredAt: Map<string, number>; recorded: Set<string> };
/** The log folded as it is read: the held orders by cause, not yet as a list. */
export type Folding = { pending: Map<string, Held>; deliveredAt: Map<string, number>; recorded: Set<string> };
/** A delivery line that retires the held causes it names. */
export type RetireLine = { delivered: string[]; at: number };
/** The digest log's path and the time of a read. */
export type DigestSite = { digestPath: string; at: number };
/** One delivery of a seat's order: when, the cause it was for, and the seat. */
export type DeliveryFact = { at: number; key: string; session: string };
/** What the tick knows that an order does not say. A part left out is NOT KNOWN, and the provider's state then omits the field rather than saying "no". */
export type TickFacts = { mainRed?: boolean; deliveries?: readonly DeliveryFact[] };
/** The dependencies of the routing: the host, the digest log, the clock, the provider, its dependencies and the tick's facts. */
export type RouteDependencies = {
  host: TriageDependencies["host"]; digestPath: string; now?: () => number; triage?: typeof triageOrder;
  triageDeps?: Omit<TriageDependencies, "host">; exclude?: ReadonlySet<string>; facts?: TickFacts;
};
/** What one tick's read shares: the causeKeys already held, the provider's answers, the time, and where the log is. */
export type Round<T> = { alreadyHeld: Set<string>; answers: Map<T, Triage>; at: number; digestPath: string; exclude: RouteDependencies["exclude"] };
/** The orders that are delivered now, and the ones held for the digest. */
export type RoutedRound<T> = { deliver: T[]; held: Held[] };
/** The fields an order must carry to take held items along. */
export type RideableOrder = { session: string; causeKey: string; prompt: string };
/** The orders with the held items each one carries, keyed by the carrying order's causeKey. */
export type RidingSplit<T> = { orders: T[]; rides: Map<string, string[]> };
/** The order a seat's flush writes, with the held causeKeys it carries. */
export type Flush = { order: GateOrder; ridden: string[] };
/** The flush orders for every seat that is due, with the held causeKeys each carries. */
export type FlushSplit = { orders: GateOrder[]; rides: Map<string, string[]> };
/** Where a delivered carrier's ridden causes are recorded, and the clock. */
export type SettleDependencies = { digestPath: string; ledgerAppend: (causeKey: string) => void; now?: () => number };
/** One UTC day of `asked` lines: how many were asked, how many of those were held, and whether the day is an incident. */
export type DigestDay = { day: string; asked: number; held: number; share: number; incident: boolean };
/** The asks and the held asks counted for one UTC day. */
export type DayCount = { asked: number; held: number };
/** The digest share of every day, and how many lines could not be read. */
export type DigestShare = { days: DigestDay[]; unreadable: number };
/** A line of the digest log as JSON, with its `asked` part possibly missing or partial. */
export type PartialLine = Partial<DigestLine> & { asked?: Partial<Asked> };
/** The facts of one asked line the share counts: when it was asked and whether it was held. */
export type AskedFacts = { at: number; held: boolean };

/** The fake provider's answer, given once per call: it is asked about one order. */
export type TriageFake = (order: AskedCall) => Promise<unknown>;
/** The request body a fake fetch records: the state and the questions as the provider was sent them. */
export type RecordedBody = { state: Record<string, unknown>; questions: Record<string, unknown> };
/** What a fake fetch is given as its init: the body as text. */
export type FakeInit = { body: string };
/** One answer of a fake reply, with the confidence the test sets on it. */
export type AnswerShape = { confidence: number };
/** What the fake provider records of each order it is asked about. */
export type AskedCall = { causeKey?: string };
/** A fake reply, given once per call. */
export type ReplyThunk = () => unknown;
