// @ts-check
import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort,ReviewState } from "../../reviewer-port/reviewer-port.ts";
import type { StartKind } from "../reviewer-start-attempts.types.ts";

/** What a start of the head of `state` of `url` is made with: the pool, the reviewer port, and what the start is (`kind`). */
export type StartWithRequest = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; kind: StartKind }>;

/** What the port answered a start, or `adopted` when it was asked for none because herdr already lists one for the head. */
export type PortStart = Awaited<ReturnType<ReviewerPort["start"]>> | "adopted";

/** The `unclaimed` reason of a start, when its claim could not be made, and nothing otherwise. */
export type UnclaimedPart = { unclaimed?: string };

/** What a start for the head of `url` answered, as the start is recorded: the port's answer for it, and what the look before it recorded. */
export type StartAnswerRequest = Readonly<{ url: string; head: string; kind: StartKind; started: PortStart; recordedBefore: boolean; earlierLook: Look | undefined }>;

/** The seat a start was made in, with the refusal of its claim, if it had one. */
export type StartedSeat = Readonly<{ label: string; tookOver?: string; unclaimed?: string }>;

/** A start that was not refused: the head it is for, the seat it took, and how it was started. */
export type CleanStartRequest = Readonly<{ url: string; head: string; started: StartedSeat; kind: StartKind }>;

/** The key a start is counted under, the seat it is kept in, and whether it is a restart. */
export type KeptStart = Readonly<{ key: string; seat: string; restart: boolean }>;

/** A start the port refused: its refusal, and the claim it could not make, if any. */
export type RefusedStart = Readonly<{ refusal: string; unclaimed?: string }>;

/** A start that was refused: the head it is for, how it was started, what the port refused it with, and what the look before it recorded. */
export type RefusedStartRequest = Readonly<{ url: string; head: string; kind: StartKind; started: RefusedStart; recordedBefore: boolean; earlierLook: Look | undefined }>;

/** Why the next try of a start is or is not waiting for a claim, and whether it is a restart. */
export type NextTry = Readonly<{ unclaimed?: string; restarts?: true }>;

/** A pull request at a head, and the key its green gap is kept under. */
export type GreenGapRequest = Readonly<{ url: string; head: string; key: string }>;

/** A start that ends what the reviewer it replaces left running: the pool, the reviewer port, the pull request, the head and the brief. */
export type EndingStart = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; head: string; brief: ReviewBrief }>;
