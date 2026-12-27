import type { Source, Decided } from "../decisions/auto-answer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { VerdictRead } from "./verdict.types.ts";

/** Writes a run's note again, once the answerer has let go of it. */
export type Reask = () => void;

/** A verdict the pool may try: the pull request, its head, the verdict's text, and how the note is written again once it has ended. */
export type Attempt = Readonly<{ url: string; head: string; body: string; again: Reask }>;

/** The verdict as read for the answerer. */
export type Verdict = Extract<VerdictRead, { reading2: string }>;

/** An attempt whose verdict was read. */
export type Ask = Attempt & Readonly<{ verdict: Verdict }>;

/** A verdict the pool may leave to a person: the pool, the run, and the verdict's `url@head`. */
export type Parking = Readonly<{ context: PoolContext; entry: Entry; id: string }>;

/** A verdict being tried. */
export type Answering = Parking & Readonly<{ ask: Ask }>;

/** What is asked about: the pull request's head and the plan decision. */
export type Asked = Readonly<{ url: string; head: string; decision: string }>;

/** The plan decision a verdict quotes, and the ticket read fresh, or why the question waits for a person. */
export type Found = Readonly<{ decision: string; ticket: Ticket }> | Readonly<{ parked: string }>;

/** What the model is asked over. */
export type Askable = Readonly<{ decision: string; ticket: Ticket; sources: readonly Source[] }>;

/** What the model is asked over, or why the question waits for a person. */
export type Eligible = Askable | Readonly<{ parked: string }>;

/** The pool's reads of pull requests, by address, as a note is written from them. */
/** The reads a note would be written from, and the call that writes it again. */
export type NoteFrom = Readonly<{ reads: PoolContext["pullReads"]; again: Reask }>;

export type Reads = Map<string, NonNullable<ReturnType<PoolContext["pullReads"]["get"]>>>;

/** Whether the verdict of a read is left out of the note for now. */
export type HeldBack = (read: Readonly<{ head: string; decision: string }>) => boolean;

/** The answer the model gave. */
export type Accepted = Extract<Decided, { answered: unknown }>["answered"];

/** What the pool remembers of a verdict: being asked about since `at`, answered at `at`, or left to a person. */
export type Memory = Readonly<{ kind: "asking"; at: number }> | Readonly<{ kind: "answered"; at: number }> | Readonly<{ kind: "parked" }>;
