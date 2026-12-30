import type { DeskSeams } from "../desk.types.ts";
import type { Ledger } from "../index.types.ts";

/** What a lease is made from: what the desk reads, and the leases that already stand. */
export type Maker = Readonly<{ seams: DeskSeams; ledger: Ledger }>;
