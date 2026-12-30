import type { Lease } from "../index.types.ts";

/** A parked lease, as `atomaut budget` lists it: its name and the cores it gave back. */
export type ParkedWords = Readonly<{ name: string; jobs: number }>;

/** A lease that is parked, with what it had. */
export type ParkedLease = Lease & Required<Pick<Lease, "parked">>;

/** What a resume is asked with: the time, and the fewest cores its lease takes. */
export type ResumeAsked = Readonly<{ now: number; least: number }>;
