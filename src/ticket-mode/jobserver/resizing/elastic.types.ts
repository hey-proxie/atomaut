import type { Lent } from "../booking/ledger.types.ts";
import type { Lease, Look, ReadLook } from "../index.types.ts";
import type { CalledBack } from "./called-back.types.ts";

/** A lease whose holder asks again. */
export type ElasticLease = Lease & Required<Pick<Lease, "elastic">>;

/** The `lease`, which is on the ledger of `look`; the jobs `owed` to asks that wait; whether the host has been calm long enough to grow (`settled`); and whether cores are `kept` for an ask that waits (HEY-306). `isShortOfMemory` says an ask that is owed cores is short of memory too (HEY-528). */
export type ShareState = Readonly<{ lease: ElasticLease; look: Look; owed: number; settled: boolean; kept?: boolean; called?: CalledBack; isFilled?: IsFilled; isShortOfMemory?: boolean }>;

/** Whether `unit` is the run of a ticket the board queued itself (HEY-523), whose elastic leases share what a person's leave. */
export type IsFilled = (unit: string | null) => boolean;

/** The jobs a lease may have under way now, and why. */
export type ShareNow = Readonly<{ jobs: number; reason: string }>;

/** The host as `look` reads it, whether its calm has settled, the time `now`, the jobs `owed` to asks that wait and whether cores are `kept` for one. */
export type SmallSeen = Readonly<{ look: Look; settled: boolean; now: number; owed: number; kept: boolean; called?: CalledBack; isFilled?: IsFilled }>;

/** What a test of `smallLeases` changes from its default: the lease on the ledger, the fields of the seen, and the fields of the look. */
export type SeenOptions = Readonly<{ lease?: Partial<Lease>; over?: Partial<SmallSeen>; look?: Partial<Look> }>;

/** Where a lease is held: by its `unit` run, or by its `service` outside the runs. */
export type HolderNames = Readonly<{ unit: string | null; service?: string }>;

/** What the asks that wait are owed of the cores: the jobs owed, the memory they take, and what is held to grow back once they have it. */
export type Owed = Readonly<{ jobs: number; bytes: number; heldBytes: number }>;

/** What the owing of jobs is worked out on: the host, its loans, the cores that cover them, and the room for memory. */
export type OwedContext = Readonly<{ look: ReadLook; lent: Lent; cover: number; spare: number }>;
