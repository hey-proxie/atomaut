import type { Answer, DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { MatchIo, UnclassedRow } from "./class-repeat.types.ts";

/** What a class is to the matcher: its definition, and the event kinds it is declared for (beyond its own `id`). */
export type MatchableClass = { id: string, name: string, guard: string | null, kinds?: readonly string[] };

/** An incident as the provider is told of it. `cause` may be a whole paragraph; only its first line is used. */
export type Incident = { kind: string, title: string, cause: string };

/** `classId` is `null` for none-of-these. `via` is `jev` only when the provider's own answer settled it. */
export type ClassMatch = { classId: string | null, via: "jev" | "none", reason?: string };

/** One question put to the provider: the state it sees, the choices with their criteria, the fallback, and the instructions. */
export type Step = { state: Record<string, string>, criteria: Record<string, string>, fallback: string, instructions: string };

/** The provider's answer to a step, with the answer it was given and whether the provider settled it. */
export type Settled = { value: string, answer: Answer, via: "jev" | "none" };

/** The deterministic rule's class and the decision dependencies for a match by guard group. */
export type MatchByGuardOptions = { expected?: MatchableClass; deps: DecisionDependencies; };

/** What a human did to a label: `labelKept` is true when the human kept it, false when they removed it. */
export type LabelOutcome = { labelKept: boolean; };

/** A reply the fake provider gives: a status, a body, or a fault (a throw, or a request that never settles). */
export type FakeReply = { status?: number; body?: unknown; throws?: boolean; hangs?: boolean };

/** One request the fake fetch was given: its URL and its init, whose body is the JSON question. */
export type FakeFetchCall = { url: string; init: any };

/** The options of the fake decision rig: the triage, the switches, the fake provider's reply and the key reader. */
export type RigOptions = { triage?: unknown, switches?: DecisionDependencies["switches"], reply?: FakeReply | FakeReply[], readKey?: (path: string) => string };

/** A row the tick tests list: its number, and optionally its title, labels, state, or whether it is a pull request. */
export type Listed = { number: number; title?: string; labels?: string[]; state?: string; pr?: boolean };

/** The options of a tick: the parts of the match io it overrides, the remembered state, and the clock. */
export type TickOptions = { match?: Partial<MatchIo>; asked?: object; now?: number };

/** One batch of rows the tick asked about, with the repository they belong to. */
export type RecordedAsk = { repo: string; rows: UnclassedRow[] };

/** The rows of the copy-drift replay: the row's number and title, the fake provider's fetch, and the groups it fills. */
export type CopyDriftRowOptions = { number: number; title: string; answering: typeof fetch; groups: CopyDriftGroups };

/** The copy-drift rows grouped by the label the provider gave them, and by the label the rule alone gave. */
export type CopyDriftGroups = { grouped: Map<string, number[]>; ruleOnly: Map<string, number[]> };

/** A child process the live match io asked to spawn: its command, its arguments and its spawn options. */
export type SpawnedChild = { command: string; args: string[]; options: any };

/** A read of the class repeats, run once by a test: its result is not used, only its effects on the match io. */
export type ReadAction = () => unknown;
