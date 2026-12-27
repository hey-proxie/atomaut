import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { RoutingDeclaration } from "../project/project-config.ts";

/** The probabilities a test sets directly (#4875): P(yes) for a yes/no question and P(level) for the score, keyed by its 1-based level. */
export type Distribution = { mechanical?: number; subsystems?: number; debugging?: number; score?: Record<number, number> };

/** The answers to the four questions, by name. */
export type Answers = { mechanical: string; subsystems: string; debugging: string; score: number };

/** The answers a test gives the fake provider: each answer's value, its confidence, the question answered under the floor, and the distributions set outright. */
export type Given = Partial<Record<keyof Answers, string | number>> & { confidence?: number; low?: keyof Answers; p?: Distribution };

/** WHAT THE API'S OPENAPI DOCUMENT REQUIRES OF A QUESTION: the subset of JSON Schema the two question schemas use. */
export type Schema = { type?: string; const?: unknown; anyOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; additionalProperties?: Schema | boolean; minItems?: number };

/** The options of `rig`: the provider's reply and the switches it runs under. */
export type RigOptions = { triage?: unknown; switches?: string; body?: unknown; haikuSwitch?: string; throws?: boolean; validates?: boolean; fetch?: unknown };

/** Counts one call the fake provider is asked. */
export type CountCall = () => number;

/** The request the fake provider is sent: its body as a JSON text. */
export type FakeInit = { body: string };

/** The dependencies `rigDependencies` builds from: the directory, the options, the switch file, the reads, the log, and the fake fetch. */
export type RigDependencyInput = { directory: string; options: RigOptions; haikuSwitch: string; reads: string[]; logPath: string; fake: typeof fetch };

/** The dependencies a rig hands to the route: the decision's, with the Haiku switch file and the routing block a test may set. */
export type RigDependencies = DecisionDependencies & { haikuSwitchPath: string; routing: RoutingDeclaration };

/** A request's questions, by name, each read for its type and instructions. */
export type QuestionsBody = { questions?: Record<string, PostedQuestion> };

/** One question as the request sends it: its type and its instructions. */
export type PostedQuestion = { type?: string; instructions?: unknown };
