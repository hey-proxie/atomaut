import type { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Board } from "../server/board-types.types.ts";
import type { DecisionSession } from "./tell-decision.types.ts";

/** The pool fixture a test's board is over. */
export type Fixture = ReturnType<typeof poolFixture>;

/** What a test does its acts on. */
export type BoardParts = Readonly<{ fixture: Fixture; pool: ReturnType<Fixture["restart"]>; board: Board; held: HeldText }>;

/** The description the test's tracker holds. */
export type HeldText = Readonly<{ description: string }>;

/** A decision a test posts, and the pool's members it replaces for that post. */
export type Posting = Readonly<{ text?: string; over?: Partial<Board["pool"]> }>;

/** What a test reads and does of its board. */
export type Made = Readonly<{ fixture: Fixture; lines: () => string[][]; post: (posting?: Posting) => Promise<Posted> }>;

/** A change to a working run that leaves it unreached, the kind answered, and what the reason says. */
export type NotReached = readonly [Partial<Entry>, DecisionSession["kind"], RegExp];

/** What a test's board is started with. */
export type FixtureGiven = Readonly<{ planFirst?: string[] }>;

/** The decision route's body, as the test reads it. */
export type Answered = Readonly<{ session: DecisionSession & { why?: string } }>;

/** What posting a decision answered. */
export type Posted = Readonly<{ status: number; session: DecisionSession & { why?: string } }>;
