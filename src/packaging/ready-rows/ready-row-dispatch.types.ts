import type { deliver } from "../../wake/fyi-queue/order-delivery.ts";

/** The arguments of the test's delivery: the orders, the agents and roster it sees, and the seams it is given. */
export type DeliverArguments = { orders: Parameters<typeof deliver>[0]; agents: Parameters<typeof deliver>[1]["agents"]; roster: Parameters<typeof deliver>[1]["roster"]; deps?: Parameters<typeof deliver>[2] };

/** The order a claim is made for: its `causeKey` ends in the row number. */
export type OrderToClaim = { causeKey: string };

/** A row a claim has made, by its number. */
export type ClaimedRow = { row: number };
