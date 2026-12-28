import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";

/** What a wait for a slot does to the lease it runs under. */
export type SlotLease = {
  park: () => Promise<void>;
  isParked: () => boolean;
  resume: (waiter: number) => Promise<void>;
  drop: () => void;
};

/** The slot folders whose holders are looked at (the first is the one waited in), how many slots each has, and where the run says what it does. `connect` is a test's. */
export type LeaseRequest = Readonly<{ directories: readonly [string, ...string[]]; slots: number; write: (text: string) => void; connect?: () => Promise<JobserverClient> }>;

/** A {@link LeaseRequest} with its defaults filled in. */
export type LeaseAsker = Required<LeaseRequest>;

/** One request put to the board. */
export type Call<T> = (client: JobserverClient) => Promise<T>;
