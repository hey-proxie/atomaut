import type { deliver } from "../../wake/fyi-queue/order-delivery.ts";

/** Puts back the process exit and write functions that a test held. */
export type ExitRestore = () => void;

/** The ledger, the delivery's answer and the `gh` runner of one tick, as the escalation test reads them. */
export type FinishedTick = { ledger: string; got: ReturnType<typeof deliver>; gh: (commandArguments: string[]) => string };
