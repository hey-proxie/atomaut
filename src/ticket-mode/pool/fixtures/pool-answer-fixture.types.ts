import type { PoolDependencies } from "../pool-seams.types.ts";
/** The in-memory ticket the fixture's tracker holds. */
export type HeldTicket = { description: string; updatedAt: string };

/**
 * What a test sets: the description the ticket holds, and the name the tracker gives the key's person. The answerer's tests also set the ticket's parent (its key and description), the host file's `tickets`
 * settings and the answerer the pool asks.
 */
export type AnswerFixtureOptions = Readonly<{
  description?: string; viewer?: string | "none"; withoutUpdate?: boolean;
  parent?: Readonly<{ key: string; description: string }>; tickets?: Readonly<Record<string, unknown>>; answerer?: PoolDependencies["answerer"]; clones?: Readonly<Record<string, string>>;
}>;

export type Writes = { description: string; herdrCallsBefore: number }[];

/** What a test does when the answer is about to settle: runs before the pool is ticked. */
export type BeforeSettle = () => void;

/** What the fake tracker is built from: the held ticket, the writes, the fixture control, and the test's parent and viewer. */
export type TrackerParts<Control> = Readonly<{ held: HeldTicket; writes: Writes; control: Control; parent: AnswerFixtureOptions["parent"]; viewer: string | "none"; withoutUpdate: boolean }>;

/** What the fake reader is built from: the held ticket, the parent, and the fixture control. */
export type ReaderParts<Control> = Readonly<{ held: HeldTicket; parent: AnswerFixtureOptions["parent"]; control: Control }>;

/** What the fake writer is built from: the held ticket, the writes, and the fixture control. */
export type WriterParts<Control> = Readonly<{ held: HeldTicket; writes: Writes; control: Control }>;

/** A fixture's `restart`, which gives back the pool a test ticks. */
export type FixtureWithRestart = { restart: (...restartArguments: never[]) => { tick: (...tickArguments: never[]) => unknown } };

/** What a run that ends on an outcome is driven through: its pool, the fixture it belongs to, and its ticket folder. */
export type EndsOnParts<Made extends FixtureWithRestart = FixtureWithRestart> = Readonly<{ pool: Pick<ReturnType<Made["restart"]>, "tick">; made: Made; directory: string }>;
