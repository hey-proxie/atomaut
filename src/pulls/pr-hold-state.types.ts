import type { Wait, WaitFacts } from "../holds/wait-condition.ts";
import type { RefFact } from "../holds/wait-condition.types.ts";
import type { IDLE_HOLD_CLASS } from "./pr-hold-state.ts";

/** A pull request that closes the target: `repo` is `owner/repo`. */
export type PullRequestRef = { number: number, repo: string };

/** What a hold on a row waits for, as the caller read it: the condition, and the target's state, labels and last change. */
export type HoldTarget = { wait: Wait, fact: RefFact };

/** A hold already in force on a target nobody is working. `key` is stable for one hold, so a detector that sees it twice files it once. */
export type IdleHoldIncident = { class: typeof IDLE_HOLD_CLASS, key: string, pr: PullRequestRef, target: string, minutes: number, reason: string };

/** A pull request as the excuse check reads it: its labels, body, comments, and when it last changed. */
export type HoldExcusedPr = { body?: string; comments?: any[]; labels?: any[]; updatedAt?: string; };

/** What a hold's excuse is checked against: the wait facts, and the current time in milliseconds. */
export type HoldExcusedGiven = { facts: WaitFacts; now: number; };

/** A pull request as a hold's reason is read from it: its body, comments and labels. */
export type HoldReasonPr = { body?: string; comments?: any[]; labels?: any[]; };

/** Why a pull request is held, as the hold said at the time: the reason, the conditions it names, and when its marker was posted. */
export type HoldReason = { reason: "until" | "manual" | "none"; waits: Wait[]; since: number | null; };

/** A held pull request as the idle-incident check reads it: its ref, its labels, and when its hold was taken (`null` when undated). */
export type IdleHoldCandidate = { pr: PullRequestRef; labels: string[]; since: number | null; };

/** The current time, and the open pull requests that close a held target. */
export type IdleHoldClock = { now: number; openPullRequests: PullRequestRef[]; };

/** A held pull request and the date its hold was taken, as the incident's key reads them. */
export type IdleHoldSince = { pr: PullRequestRef; since: number | null };

/** How long a hold has been idle on its target, in minutes, and the reason the target is idle. */
export type IdleMinutesAndReason = { minutes: number; reason: string; };

/** The open pull requests that close a target, as a target's idle check is given them. */
export type OpenPullRequestsGiven = { openPullRequests: PullRequestRef[]; };

/** What one hold remembers between ticks, keyed by {@link holdHolderKey}: when its holder was first read idle, when it was woken, when the decision was asked. */
export type HolderMemory = { idleSince: number; wokenAt?: number; escalatedAt?: number };

/** `worker-state.ts`'s declaration, narrowed to what a hold reads (a leaf cannot import it: it reads the file system). */
export type HolderDeclaration = { state: string; at: number; pr?: { number: number; repoKey?: string } };

/** A held pull request as the reading needs it: `since` is the hold marker's date (`holdReasonOf`'s), `approved` is GitHub's own `reviewDecision`. */
export type HeldPr = { number: number; repoKey?: string; since: number | null; approved: boolean };

/** A held pull request and the holder whose hold it is. */
export type HolderOfPr = { pr: HeldPr; holder: string };

/** One agent of the agents listing: its label and its status. */
export type HolderAgent = { label: string; status: string };

/** What a holder step is decided from: the holder, its held pull request, the agents listing (`null` when refused), and its declaration. */
export type HolderStepInput = { holder: string; pr: HeldPr; agents: HolderAgent[] | null; declaration: HolderDeclaration | undefined };

/** A hold's memory from the last tick (`undefined` for none), and the current time. */
export type HolderMemoryClock = { memory: HolderMemory | undefined; now: number };

/** A holder's memory, the current time, and whether the holder no longer exists. */
export type HolderIdleInput = { memory: HolderMemory | undefined; now: number; gone: boolean };

/** One holder's step for a tick: what it does, whether the holder is gone, how long it has been idle, and the memory to keep. */
export type HolderStep = { step: "none" | "wake" | "escalate"; gone: boolean; idleMinutes: number; memory: HolderMemory | null };

/** One order of the gate: the shape `wake` reads. `fallback*` is `routeWithFallback`'s, for a recipient that no workspace carries. */
export type HolderOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string;
  fallback?: string; fallbackOnlyIfAbsent?: boolean; fallbackPrompt?: string };

/** The fallback an order to a gone holder carries: the seat to ask, whether only when the recipient is absent, and the prompt for it. */
export type HolderFallback = { fallback: string; fallbackOnlyIfAbsent: boolean; fallbackPrompt: string };

/** The inputs of one tick's holds: the open pull requests, the agents listing, each holder's declaration, the memory, and the time. */
export type HolderOrdersInput = { prs: OpenPr[]; agents: HolderAgent[] | null;
  declarations: Map<string, HolderDeclaration>; memory: Record<string, HolderMemory>; now: number };

/** The orders a tick gives, and the memory the next tick starts from. */
export type HolderOrdersResult = { orders: HolderOrder[]; memory: Record<string, HolderMemory> };

/** How long a holder has been idle, and whether it is gone. */
export type HolderOrderGiven = { idleMinutes: number; gone: boolean };

/** How long a holder has been idle. */
export type IdleMinutesGiven = { idleMinutes: number };

/** A label as a listing gives it: an object with a `name`, or a bare value. */
export type LabelLike = { name?: unknown };

/** A manager's comment on a held pull request, posted after its hold was taken. */
export type ManagerDirection = { seat: string; author: string; body: string; at: number };

/** What is said about the hold itself: who, since when and why, in the words the hold recorded, and the manager directions posted on it since. */
export type HoldFacts = { pr: HeldPr; holder: string; reason: string; directions: ManagerDirection[] };

/** A comment as a listing gives it, before it is read as a manager direction. */
export type RawComment = { author?: { login?: unknown } | null; body?: unknown; createdAt?: unknown };

/** An open pull request as the holds read it: its number, repository, labels, body, comments and decision. */
export type OpenPr = { number: number; repoKey?: string; labels?: unknown[]; body?: string; comments?: unknown[]; reviewDecision?: string | null };
