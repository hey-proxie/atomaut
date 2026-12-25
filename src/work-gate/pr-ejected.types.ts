import type { CanaryState } from "../org-health/fleet-build-readings.ts";
import type { ArmingPort } from "./vocabulary.ts";
import type { GhRun, LineSink } from "./index.types.ts";

/** What the gate knows of one ejection: when, which run, which subtests. */
export type EjectionFacts = { removedAt: string | null; runId: number | null; failingTests: string[] | null; };

/** One candidate's inputs to the ejection read: its number, the runner, the list of still-unarmed numbers it joins, and the facts and evidence being built. */
export type CandidateSorting = {
  number: number; run: GhRun; stillUnarmed: number[];
  ejections: Map<number, EjectionFacts>; evidence: Map<number, EjectionEvidence>;
};

/** What `readEjections` returns: the numbers still unarmed, and the facts and the evidence of each ejection. */
export type EjectionsRead = { unarmed: number[]; ejections: Map<number, EjectionFacts>; evidence: Map<number, EjectionEvidence>; };

/** A merge group run that carries its id. */
export type IdentifiedRun = MergeGroupRun & { id: number; };

/** The timeline items of a pull request, as the tick read them. */
export type TimelineItems = { nodes?: unknown };

/** A pull request with its timeline, as the tick read it. */
export type TimelinePullRequest = { timelineItems?: TimelineItems };

/** A merge group run as the code host lists it: its branch, its conclusion (`null` while it runs), and when it was created. */
export type MergeGroupRun = { head_branch: string; conclusion: string | null; created_at: string };

/** One failing job of the ejected run and the source file its log names (`null` when it names none); `network` is the install step's network or registry line (agent-org#1647). */
export type JobFailure = { job: string; file: string | null; network?: string };

/** One line of a failed job's log, with the step it belongs to, as `--log-failed` prints it. */
export type JobLogEntry = { step: string; line: string };

/** `infrastructure` (agent-org#1647) carries `line`: the network or registry line that says so. */
export type Ownership = { kind: "outside" | "own" | "unknown" | "infrastructure"; why: string; line?: string; };

/** What `readEjections` read besides the facts the order carries: kept apart because the order's facts are compared whole by their tests. */
export type EjectionEvidence = { failedEntries: number; log: string | null; runs: MergeGroupRun[] | null; };

/** The tick's inputs for the re-queue: pull requests, the scope, the runner, the port factory, the flag state, the clock, the log and the evidence. */
export type RequeueContext = {
  prs: readonly any[]; scope: string; run: GhRun; portFor: (scope: string) => ArmingPort; state: CanaryState; now: number; log: LineSink;
  evidence: ReadonlyMap<number, EjectionEvidence>;
};

/** An ejection that stays the owner's although its failure is a network error in an install step (agent-org#1647): `at` is the removal's epoch ms, `null` when the timeline did not say. */
export type NetworkNotRequeued = { number: number; at: number | null; line: string; why: string };

/** What the re-queue of the ejections came to: the ones kept, the re-queued, the stranded, and the network ones left to the owner. */
export type RequeueOutcome = { remaining: Map<number, EjectionFacts>; requeued: number[]; stranded: number[]; networkNotRequeued: NetworkNotRequeued[]; };

/** What the gate says about one ejection: re-queue it, or keep today's order (`outside` when the failure was shown not to be the PR's own, which is what makes it stranded past the clock). `network` is the install line when it was one. */
export type RequeueDecision = { requeue: true; why: string; network?: string; flag: string } | { requeue: false; why: string; outside: boolean; network?: string };

/** Which of the two re-queues are on. The first answers "main was red and is green"; the second "the install lost its connection". */
export type Allowed = { ejected: boolean; infra: boolean };

/** The inputs of one ejection's decision. */
export type RequeueDecisionInput = { number: number; facts: EjectionFacts; context: RequeueContext; allowed: Allowed };

/** One ejection being settled: its decision, and the tick's context and outcome. */
export type RequeueStep = { number: number; facts: EjectionFacts; decision: RequeueDecision; context: RequeueContext; outcome: RequeueOutcome };

/** The record of one re-queue: the pull request, the tick's context, why, and the flag it was decided under. */
export type RequeueRecord = { number: number; context: RequeueContext; why: string; flag: string };

/** The reason and the flag an ejection was re-queued under. */
export type RequeueReason = { why: string; flag: string; };

/** The decision a network note is written from: the install line when there was one, and why. */
export type NetworkDecision = { network?: string; why: string; };

/** One ejection's network note: its decision, and the tick's outcome and context. */
export type NetworkNote = { number: number; facts: EjectionFacts; decision: NetworkDecision; outcome: RequeueOutcome; context: RequeueContext };

/** The inputs of the outside-the-diff check: the failing jobs, and the files the pull request changes (`null` when the list is not whole). */
export type OwnershipInput = { failures: readonly JobFailure[]; changed: readonly string[] | null; };

/** The inputs of the green check for an outside failure. */
export type GreenOutsideInput = { facts: EjectionFacts; evidence: EjectionEvidence; owned: Ownership };

/** The options of a kept decision: whether the failure was outside the diff, and its network line when it was one. */
export type KeepOrderOptions = { outside?: boolean; network?: string; };

/** Whether the newest merge group is green, and the reason in words. */
export type GreenCheck = { green: boolean; why: string; };

/** A stranded ejection being noted: the tick's context and outcome, and why it was not re-queued. */
export type StrandedNote = { context: RequeueContext; outcome: RequeueOutcome; why: string; };

/** A re-queued pull request being marked: its number, why, and the tick's context and outcome. */
export type RequeueMarked = { number: number; why: string; context: RequeueContext; outcome: RequeueOutcome };
