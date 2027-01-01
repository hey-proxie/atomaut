import type { Ask } from "./index.types.ts";

/** What differs between the `check:changed` leases the tests make: what its ask says, and the kept peaks of it. */
export type ChangedCheck = {
  ask?: Partial<Ask>;
  workers?: number;
  kept?: number;
};
