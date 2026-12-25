import type { deliver as settlingDeliver } from "./wake/fyi-queue.ts";

/** The arguments of the test's delivery: the orders, the agents and roster it sees, and the seams it is given. */
export type DeliverArguments = { orders: Parameters<typeof settlingDeliver>[0]; agents: Parameters<typeof settlingDeliver>[1]["agents"]; roster: Parameters<typeof settlingDeliver>[1]["roster"]; deps?: Parameters<typeof settlingDeliver>[2] };

/** The order a claim is made for: its `causeKey` ends in the row number. */
export type OrderToClaim = { causeKey: string };

/** A row a claim has made, by its number. */
export type ClaimedRow = { row: number };
