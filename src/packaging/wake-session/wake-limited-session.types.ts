import type { deliver as settlingDeliver } from "../../wake/fyi-queue/order-delivery.ts";
import type { deliverHandoffs as settlingDeliverHandoffs } from "../../wake/session-endings.ts";

/** One order delivery as the test drives it: the orders, the agents, the roster and the dependencies. */
export type DeliverCall = {
  orders: Parameters<typeof settlingDeliver>[0]; agents: Parameters<typeof settlingDeliver>[1]["agents"];
  roster: Parameters<typeof settlingDeliver>[1]["roster"]; deps: Parameters<typeof settlingDeliver>[2];
};

/** One handoff delivery as the test drives it: the handoffs, the agents, the roster and the dependencies. */
export type DeliverHandoffsCall = {
  handoffs: Parameters<typeof settlingDeliverHandoffs>[0]; agents: Parameters<typeof settlingDeliverHandoffs>[1]["agents"];
  roster: Parameters<typeof settlingDeliverHandoffs>[1]["roster"]; deps: Parameters<typeof settlingDeliverHandoffs>[2];
};

/** Sends one delivery call and returns whatever the delivery gives back. */
export type DeliverSender = (call: DeliverCall) => unknown;

/** Says why a session is out of usage allowance, or null when it is not. */
export type Unavailable = (label: string) => string | null;

/** What one delivery, or a run of them, sent, refused and tripped. */
export type DeliveryTally = { sent: string[]; refused: string[]; stuck: string[] };

/** The fields of one outage: the scratch directory, the home read from, the clock and the seat offered to. */
export type OutageCall = { directory: string; home: string; now: number; seat?: string };

/** The fields of one offer of the outage's order to a seat. */
export type OfferCall = { seat: string; home: string; now: number; ledger: string; run: (arguments_: string[]) => string };

/** What a test changes about the herdr read of an allowance check: its reply, or the session id. */
export type AllowanceOver = { get?: string | Error; id?: string };

/** A body run while `HOME` is another directory. */
export type HomeBody = () => void;
