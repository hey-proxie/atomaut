import type { Decided, Source } from "../decisions/auto-answer.types.ts";
import type { Unused } from "../guidance/guidance.types.ts";
import type { answerFixture } from "../pool/fixtures/pool-answer-fixture.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { HandedBackOutcome } from "./plan-attach.types.ts";

/** A run held while its question is answered: the pool it is on, its entry, the outcome that asked, how it is parked, and its place. */
export type HeldRun = Readonly<{ context: PoolContext; entry: Entry; outcome: HandedBackOutcome; park: Park; place: RunPlace }>;

/** The answer the answerer decided on, when it gave one. */
export type Answered = Extract<Decided, { answered: unknown }> & Readonly<{ how?: string }>;

/** The question a run asked, and the escalation item it names, if any. */
export type Asked = Readonly<{ question: string; escalation?: string }>;

/** What came of writing an automatic answer into the ticket: the heading it stands under, or why it was not written. */
export type Written = Readonly<{ heading: string }> | Readonly<{ refused: string }>;

/** The run's outcome, which holds the question it asked, and how the run is ended for a person. */
export type GivenOutcome = { outcome: HandedBackOutcome; park: Park };

/** Ends a run for a person, naming on its card the project decisions that could not be relied on, when there are any. */
export type Park = (entry: Entry, unused?: readonly Unused[]) => void;

/** What came of deciding: an answer or a park from the answerer or the decisions, or the decisions that match and cannot be relied on. */
export type Settled = Answered | Extract<Decided, { parked: string }> | Readonly<{ unused: readonly Unused[] }>;

/** The ticket's description and the sources of a run's question, or the parked reason when one of them could not be read. */
export type SourcesRead = Readonly<{ ticket: string; sources: readonly Source[] }> | Extract<Decided, { parked: string }>;

/** The parent ticket of a run, read fresh: its key, its description and its URL. */
export type ParentTicket = Readonly<{ key: string; description: string; url: string }>;

/** The run with its ticket read fresh, and the parent ticket when the ticket names one. */
export type TicketsRead = Readonly<{ run: Entry; parent: ParentTicket | null }>;

/** One answerer prompt the test records: the prompt text and the model it is asked with. */
export type AskedPrompt = { prompt: string; model: string };

/** An event of the run's log that the test reads the sources of an answer from. */
export type SourcedEvent = { sources?: readonly string[] };

/** The state a test makes of the answer fixture before it settles: the fixture it is handed. */
export type FixtureBeforeSettle = (made: ReturnType<typeof answerFixture>) => void;
