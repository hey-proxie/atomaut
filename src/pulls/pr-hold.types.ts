import type { HeldPr } from "../pr-hold/host-reads.types.ts";
import type { HolderAgent, HolderDeclaration, HolderMemory } from "./pr-hold-state.types.ts";

/** The fields of a held pull request the test's fixture can set. */
export type HeldPrOver = { number?: number; holders?: string[]; approved?: boolean; marked?: boolean };

/** A held pull request as the fixture builds it: its labels, its comments and its decision. */
export type HeldPrFixture = { number: number; labels: { name: string }[]; comments: { body: string; createdAt: string }[]; reviewDecision: string };

/** The memory of every hold, keyed by the hold's key. */
export type MemoryByHold = Record<string, HolderMemory>;

/** The inputs one tick of the test takes: the pull requests, the agents listing, the declarations, the memory, and the minute. */
export type TickOver = { prs?: HeldPrFixture[]; agents?: HolderAgent[]; refused?: boolean; declarations?: Map<string, HolderDeclaration>; memory?: MemoryByHold; at: number };

/** The inputs the test's ticks share across minutes. */
export type TicksOver = { agents?: HolderAgent[]; declarations?: Map<string, HolderDeclaration>; prs?: HeldPrFixture[] };

/** A declared pull request, named by its number only. */
export type DeclaredPullRequest = { number: number };

/** The pull request a cycle take runs over: the closer's and the held pull request's bodies, and whether the closer can be read. */
export type CycleShape = { closerBody?: string, heldBody?: string, closer?: boolean };

/** The `--until` flag as it was read: the condition it names, or `null`, and the reason it could not be read, if it could not. */
export type UntilFlag = { value: string | null; error?: string; };

/** A hold being taken: the pull request, the session taking it, the sessions it displaces, whether it is armed, and the condition it waits for. */
export type Take = { pr: HeldPr; session: string; holders: string[]; steal: boolean; until: string | null };

/** What is announced when a hold is taken: the pull request, the session, who it displaces, whether it was armed, and why it was taken. */
export type AnnounceHeld = { pr: HeldPr; session: string; displaces: string[]; wasArmed: boolean; reason: string };

/** A take that displaces the holders before it: the pull request, the session, who is displaced, and the labels already removed. */
export type TakeAfterDisplacing = { pr: HeldPr; session: string; displaces: string[]; removed: string[]; };

/** A take that displaced some holders and then failed to add its own label: the labels removed so far, and the error. */
export type PartialTake = { pr: HeldPr; session: string; removed: string[]; error: unknown; };

/** The inputs of the hold decision: the sessions that hold the pull request, the session taking it, and whether `--steal` was passed. */
export type HoldDecisionGiven = { holders: string[]; session: string; steal: boolean; };

/** What taking a hold should do: whether to act, the exit code, the message, and the sessions it displaces. */
export type HoldDecision = { act: boolean; code: number; message: string; displaces: string[]; };
