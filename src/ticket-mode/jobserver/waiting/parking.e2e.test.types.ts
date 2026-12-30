import type { Desk } from "../desk.ts";
import type { Lease } from "../index.types.ts";
import type { JobserverSocket } from "../socket.types.ts";

/** A desk on a served socket, a slot folder, and a run of this process that holds a lease there, on a host under pressure until `calmDown`. */
export type ParkedHost = Readonly<{
  desk: Desk;
  served: JobserverSocket;
  directory: string;
  environment: NodeJS.ProcessEnv;
  write: (text: string) => void;
  said: () => string;
  mine: () => Lease;
  calmDown: () => void;
}>;

/** A run that wants a slot: whether it has one, and how to see it end. */
export type Wanting = Readonly<{ hasSlot: () => boolean; done: () => Promise<void> }>;
