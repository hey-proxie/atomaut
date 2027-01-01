import type { FixtureInstance } from "./fixture-instance.ts";

/** Where a run's scripted worker is: not started yet, at work, interrupted by herdr's restart, its turn unanswered by the model provider, done with its turn, or wedged (it never moves again). */
export type WorkerState = "fresh" | "working" | "interrupted" | "unanswered" | "done" | "wedged";

/** The scripted workers of one fixture, by pane, so a run started again in a new pane gets a fresh worker. */
export type Crew = Readonly<{
  /** Every run's worker takes one step for what the board did in the last pass. */
  step: () => void;
  /** herdr restored every pane: each worker that was at work is interrupted, and carries on only once the board prompts it. */
  interrupt: () => void;
  /** The worker of `key`'s current pane never moves again: its agent stays as herdr last listed it, and it writes nothing. */
  wedge: (key: string) => void;
  /** `key`'s worker ends its turn with `outcome` in place of `checked`. An outcome given as a function is made as the turn ends, so what the worker did on that turn is there when it says so. */
  endWith: (key: string, outcome: WorkerEnd) => void;
  /** From now on the model provider answers no worker's turn. */
  providerGoesDown: () => void;
  providerComesBack: () => void;
}>;

/** What a scripted worker ends its turn with: the outcome itself, or how it is made when the turn ends. */
export type WorkerEnd = Readonly<Record<string, unknown>> | (() => Readonly<Record<string, unknown>>);

/** One fault-injection scenario: its name, the faults it injects in words, and what it does to a fixture instance once its runs are queued. With `planFirst` its runs are queued to be planned first. */
export type Scenario = Readonly<{ name: string; faults: string; planFirst?: boolean; inject: (fixture: FixtureInstance, crew: Crew) => Promise<void> }>;

/** The crew's state: the fixture it works on, each pane's worker state, and the outcome each run's worker ends with. */
export type CrewWorkers = Readonly<{
  fixture: FixtureInstance;
  keys: readonly string[];
  states: Map<string, WorkerState>;
  outcomes: Map<string, WorkerEnd>;
  provider: { isDown: boolean };
  /** How many prompts each unanswered worker's pane had when its turn failed. */
  unanswered: Map<string, number>;
}>;

/** Work that runs on its own and answers a value once it settles. */
export type AsyncWork<T> = () => Promise<T>;

/** The value a piece of work answers with, and the lines the board wrote to its journal (stderr) while it ran. */
export type JournaledValue<T> = Readonly<{ value: T; journal: string[] }>;

/** The value a piece of work answers with, and how many network calls it tried, all refused. */
export type CountedFetchValue<T> = Readonly<{ value: T; fetches: number }>;

/** The count of network calls a refusing fetch has been asked for. */
export type FetchCounter = { fetches: number };

/** What a command run printed to stdout and the code it exited with. */
export type CommandRun = { stdout: string; code: number };
