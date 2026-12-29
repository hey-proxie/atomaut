import type { readFileSync } from "node:fs";

import type { DecisionUse } from "../decision-provider/decision-uses.ts";
import type { Described, TriageDependencies } from "../routes/triage-provider.types.ts";

/** The five descriptions of a `score`'s levels, level 1 first: what the API is sent as `criteria`, where a description's position is its score. A level is text or structure. */
export type ScoreLevels = readonly [Described, Described, Described, Described, Described];
/** A `choice` among `criteria` or a `score` from 1 to 5 over `levels`, with the deterministic `fallback` this use takes in the provider's place and an optional floor of its own. */
export type Question = (
  | { type: "choice"; instructions: string; criteria: Readonly<Record<string, Described>>; fallback: string }
  | { type: "score"; instructions: string; levels: ScoreLevels; fallback: number }
) & { minConfidence?: number };
export type Value = string | number;
/**
 * `asked` is what the provider said when `fellBack` replaced it (an answer under the floor); `reason` says why it was replaced. `probabilities` is the provider's WHOLE distribution,
 * kept whether or not the floor replaced the value: keyed by choice for a `choice` and by the 1..5 level for a `score` (the scale `value` is on). It is absent when the
 * answer carried none that could be read, and a caller that decides on probabilities must treat absent as "not given", never as zero. `value` and `fellBack` stay as they were
 * for every caller that does not read the probabilities.
 */
export type Answer = { value: Value; confidence?: number; probabilities?: Readonly<Record<string, number>>; fellBack: boolean; reason?: string; asked?: Value };
/**
 * `via` is `jev` when at least one answer came from the provider, else `none` with the `reason`. The answers are always there: the fallback is a value, not an absence.
 * An answer the floor held back still counts as the provider's, since it carries a confidence; a malformed one does not.
 */
export type Decision = { use: DecisionUse; via: "jev" | "none"; fellBack: boolean; reason?: string; answers: Record<string, Answer> };
/** The dependencies a `decide` call is given: the host, the clock, the switches and the files it reads and writes. */
export type DecisionDependencies = TriageDependencies & {
  /** The switches already read (a caller whose own declaration is its switch); otherwise they are read from `switchesPath`. */
  switches?: Readonly<Partial<Record<DecisionUse, boolean>>>;
  switchesPath?: string;
  logPath?: string;
  /** The caller's name for the subject (a causeKey, a row number): what `recordOutcome` is later given. */
  id?: string;
  now?: () => number;
  read?: typeof readFileSync;
};

/** The decision uses the switches file turns on or off. */
export type Switches = Readonly<Partial<Record<DecisionUse, boolean>>>;
/** The calibrated floor of each `<use>.<question>` that has one. */
export type Floors = ReadonlyMap<string, number>;
/** The diagnostic, process state and reader a switches or floors file is read with. */
export type Environment = Required<Pick<TriageDependencies, "diagnostic">> & { state: NonNullable<TriageDependencies["state"]>; read: typeof readFileSync };

/** A file read as JSON: `absent` when there is no file, `unreadable` when it could not be read or parsed, else the `value` it held. */
export type JsonFile = { kind: "absent" } | { kind: "unreadable" } | { kind: "parsed"; value: unknown };

/** Where a warning is said: the `diagnostic` it is written to, and the process `state` it is said once under. */
export type WarningSink = Pick<Environment, "diagnostic" | "state">;

/** The inputs of a decision that is asked: the use, the state sent, the questions, and the dependencies. */
export type DecideCall = { use: DecisionUse; state: Readonly<Record<string, unknown>>; questions: Readonly<Record<string, Question>>; dependencies: DecisionDependencies };

/** The inputs of an answer: the use, its questions, the provider's raw answers, the floor default and the floors. */
export type AnswerCall = { use: DecisionUse; questions: Readonly<Record<string, Question>>; raw: Record<string, unknown>; floorDefault: number; floors: Floors };

/** The switches a read of the switches file gives, and whether the file was there and could not be used. */
export type SwitchesReading = { switches: Switches; unusable: boolean };

/** An error that may carry a Node error code, such as `ENOENT`. */
export type ErrorWithCode = { code?: string };

/** The inputs of a decision's log line: the decision, the state it was made from, the dependencies, and the time. */
export type LoggedCall = { decision: Decision; state: Readonly<Record<string, unknown>>; dependencies: DecisionDependencies; at: number };

/** A caller's request for a decision: the state sent, the questions asked, and the caller's dependencies. */
export type DecisionRequest = { state: Readonly<Record<string, unknown>>; questions: Readonly<Record<string, Question>>; deps: DecisionDependencies };

/** The inputs of writing a decision's log line when it was asked. */
export type WriteIfAskedCall = { decision: Decision; state: Readonly<Record<string, unknown>>; dependencies: DecisionDependencies; now: () => number; diagnostic: Diagnostic; asked: boolean };

/** The inputs of settling one answer: its question, the provider's raw reply, the calibrated score and the floor's default. */
export type SettleCall = { question: Question; raw: unknown; calibrated: number | undefined; floorDefault: number };

/** One answer as the provider's reply gives it, once its value and confidence are read. */
export type ReadAnswer = { value: Value; confidence: number; probabilities?: Record<string, number> };

/** The fields of a provider's raw reply to one question, before they are read. */
export type RawAnswer = { choice?: unknown; score?: unknown; confidence?: unknown; probabilities?: unknown };

/** The inputs of recording an outcome: the outcome label, the dependencies the line is written with, and the reason. */
export type OutcomeCall = { outcome: string; deps: Pick<DecisionDependencies, "logPath" | "now" | "diagnostic">; reason?: string };

/** Says one line of a warning or a log. */
export type Diagnostic = (line: string) => void;

/** A call that carries the diagnostic, state and reader a decision reads its files with. */
export type WithEnvironment = { environment: Environment };

/** A canned reply the stubbed provider gives: its status, body, and whether it throws or hangs. */
export type ProviderReply = { status?: number; body?: unknown; throws?: boolean; hangs?: boolean };

/** The options a test rig is built with: the host's triage, the switches and floors it writes, the reply and the key it reads. */
export type RigOptions = { triage?: unknown; switches?: string; floors?: string; reply?: ProviderReply; readKey?: (path: string) => string };

/** One request the stubbed fetch received: its URL and its init. */
export type FetchCall = { url: string; init: SentInit };

/** What the provider request is sent with, as a test reads it. */
export type SentInit = { method?: string; headers: Record<string, string>; body: string; signal?: AbortSignal };

/** One line of the decision log, as far as a test reads it: an outcome line has `outcome`, a decision line has `answers`. */
export type LoggedLine = { outcome?: unknown; answers?: unknown };

/** The answers of a decision, reduced to what a test reads of each: its value. */
export type AnsweredDecision = { answers: Record<string, { value: unknown }> };
