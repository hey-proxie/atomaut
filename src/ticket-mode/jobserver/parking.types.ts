import type { Lease } from "./index.types.ts";

/** A parked lease, as `atomaut budget` lists it: its name and the cores it gave back. */
export type ParkedWords = Readonly<{ name: string; jobs: number }>;

/** A lease that is parked, with what it had. */
export type ParkedLease = Lease & Required<Pick<Lease, "parked">>;
