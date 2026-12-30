import type { ReadinessView } from "../../../../src/ticket-mode/readiness/readiness.types.ts";
import type { Client } from "../../api/client.ts";

/** Each listed ticket's readiness, by key: empty while the feature is off, before the instance answers, or on an instance from before the route. */
export type ReadinessScores = ReadonlyMap<string, ReadinessView>;

/** What the instance answered for the tickets asked: the keys asked, joined, and the scores it gave. */
export type Answered = Readonly<{ asked: string; scores: ReadinessScores }>;

/** Receives what the instance answered. */
export type SetAnswered = (answered: Answered) => void;

/** The state of one run of the poll: whether its effect has ended, and the timer of its next ask. */
export type Control = Readonly<{ isStopped: () => boolean; schedule: (next: () => void) => void; stop: () => void }>;

/** One run of the poll: the client, the keys asked, where the answer goes, and the run's control. */
export type Poll = Readonly<{ client: Client; asked: string; setAnswered: SetAnswered; control: Control }>;
