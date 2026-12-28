import type { Desk } from "./desk.ts";
import type { JobserverSocket } from "./socket.types.ts";
import type { Lease } from "./index.types.ts";

/** A private slot folder with both slots held, and how to free them and hold them again. A waiting run may take a freed slot before both are seen free: `isTakenAgain` says it has. */
export type FullSlots = Readonly<{ directory: string; free: (isTakenAgain?: () => boolean) => Promise<void>; hold: () => Promise<void> }>;

/** A desk on a served socket, a full slot folder, and a run of this process that holds a lease there. */
export type ParkedHost = Readonly<{
  desk: Desk;
  served: JobserverSocket;
  slots: FullSlots;
  environment: NodeJS.ProcessEnv;
  write: (text: string) => void;
  isWaitingForCores: () => boolean;
  mine: () => Lease;
  takeCores: () => EndLease;
}>;

/** Ends the lease that took the cores. */
export type EndLease = () => void;

/** A run that wants a slot: whether it has one, and how to see it end. */
export type Wanting = Readonly<{ hasSlot: () => boolean; done: () => Promise<void> }>;
