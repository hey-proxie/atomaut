import type { ListedAgent } from "../../../src/agents/herdr-agents.ts";
import type { ReviewState } from "../../../src/plugins/contracts/code-host.types.ts";
import type { ReviewBrief, ReviewerRef, StartHow } from "../../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewDiff } from "../../../src/plugins/manifest.ts";
import type { ReviewerGate } from "../../../src/plugins/manifest.types.ts";
import type { Engine } from "../engine/index.types.ts";
import type { SeatEngine } from "../engine/engine-state.types.ts";
import type { Context, Seat } from "./port-context.types.ts";
import type { Claimed } from "./review-claims.types.ts";

/** A refusal a step of the port gives: the words that say why it did not go on. */
export type PortRefusal = Readonly<{ refusal: string }>;

/** A prompt that was sent, or the refusal that says why it was not. */
export type SentPrompt = { sent: true } | { refusal: string };

/** What a start is given: its brief, its seat, the model it starts on and how it waits for its claim. */
export type StartFor = Readonly<{ brief: ReviewBrief | undefined; seat: Seat; model: string | undefined; claimWaits: StartHow["claimWaits"] }>;

/** A start's plan: its reference, what it starts for, the pull request's state, the agents listed and the engine it runs on. */
export type StartPlan = Readonly<{ ref: ReviewerRef; start: StartFor; state: ReviewState; agents: readonly ListedAgent[]; engine: Engine }>;

/** A start's plan once its checkout, its diff and its claim are made. */
export type SpawnPlan = StartPlan & Readonly<{ tree: Readonly<{ path: string; head: string; note?: string }>; diff: ReviewDiff; claimed: Extract<Claimed, { tookOver: string | null }> }>;

/** A seat as a prompt names it: its label and its key. */
export type SeatLabelKey = { label: string; key: string };

/** What a prompt is written from, through `context`, for `seat`: the facts of the pull request, `ref` and `brief`, and the engine the reviewer runs on, when known. */
export type PromptPlan = Readonly<{ context: Context; seat: SeatLabelKey; facts: PromptFacts; ref: ReviewerRef; brief: ReviewBrief | undefined; runs: Pick<SeatEngine, "engine" | "model"> | null }>;

/** The facts a prompt is written from: the pull request's state, its diff and the note of its checkout, when there is one. */
export type PromptFacts = Readonly<{ state: ReviewState; diff: ReviewDiff; checkoutNote?: string }>;

/** The checkout's `expected` head and branch, when the view names a branch. */
export type ExpectedCheckout = Readonly<{ expected?: Readonly<{ head: string; branch: string }> }>;

/** What a start checks before it starts: the pull request, its head, the gate's trust, its state and its brief. */
export type StartStateCheck = { pr: string; head: string; trust: ReviewerGate["trust"]; state: ReviewState; brief: ReviewBrief | undefined };

/** What a started reviewer is decided from: its seat and the claim it took. */
export type StartedDecisionOptions = { seat: Seat; claimed: Extract<Claimed, { tookOver: string | null }> };

/** What a started reviewer reports: its label, and the claim it took over or could not make. */
export type StartedDecision = { label: string; tookOver?: string; unclaimed?: string };

/** A pull request and the checkout of it that Codex is to trust. */
export type PullTree = { pr: string; tree: string };

/** A pull request's view and the head it is read at. */
export type ViewHead = Readonly<{ view: ReviewState["view"]; head: string }>;

/** The `standingAt` of a re-review prompt, when the block it answers is at a known commit. */
export type StandingAt = { standingAt?: string };
