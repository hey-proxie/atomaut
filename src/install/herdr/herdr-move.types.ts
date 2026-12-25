import type { ServiceDeps as ServiceDependencies, Started, Unit } from "../service.ts";
import type { HerdrPlace } from "./herdr-place.types.ts";

/** The seams of the herdr start: the services, the live-run count, where the server runs, the waits and the time limit. */
export type MoveDependencies = Readonly<{
  services: ServiceDependencies;
  /** The runs the instance has live, or null when its queue cannot be read. */
  liveRuns: () => number | null;
  /** Where the server of `session` runs now. */
  placeOf: (session: string) => HerdrPlace;
  wait: (ms: number) => Promise<void>;
  /** How long the unit's start may take, in ms. Default 60 s; a test passes a short one. */
  limitMs?: number;
  /** Starts the herdr unit. Default `startService("herdr", services)`; the transcript passes one that never settles, to show the move's time-out (HEY-20). */
  start?: (services: ServiceDependencies) => Promise<Started>;
}>;

/** The options of the herdr start: whether a server that runs outside the unit is moved into it now. */
export type MoveStartOptions = { move: boolean };

/** Receives each step's line as it finishes. */
export type SayLine = (line: string) => void;

/** Receives a step's number and what it said, to print it as the step's line. */
export type Report = (stepNumber: number, text: string) => void;

/** The server a move is for: its herdr session, where it runs before the move, and whether that is outside the unit. */
export type MoveTarget = { session: string; place: HerdrPlace; outside: boolean };

/** What the refusal of a start without `move` is judged on: the target, and the wiring that counts the live runs. */
export type RefusalInput = MoveTarget & { move: boolean; dependencies: MoveDependencies };

/** What registering the herdr unit is given: the services, the unit and the line to report. */
export type RegisterUnitInput = { services: ServiceDependencies; unit: Unit; report: Report };

/** What stopping the server outside the unit is given. */
export type StopOutsideInput = MoveTarget & { dependencies: MoveDependencies; report: Report };

/** What starting the herdr unit in a move is given: the wiring, the log hint and the line to report. */
export type StartInUnitInput = { dependencies: MoveDependencies; logHint: string; report: Report };

/** What waiting for the server in the unit is given: the session and the wiring. */
export type AnswerInUnitInput = { session: string; dependencies: MoveDependencies; report: Report };

/** One step of the move: its number, what it is doing, what to do when it fails, and its work. */
export type StepInput<T> = { stepNumber: number; doing: string; fix: string; body: () => T | Promise<T> };
