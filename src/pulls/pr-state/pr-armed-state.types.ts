import type { QueueEjection } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The pull request an arming check asks about: its number, its repository, and the caller's own executor for the read, if it has one. */
export type ArmedAsk = { number: string | number; repo: string; run?: (ghArguments: string[]) => string };

/** A refusal to arm or to ready a pull request: the kind of refusal, and why. */
export type ArmRefusal = { kind: "ejected" | "held" | "cannot-ask"; why: string };

/** The outcome of an arming check: clear to go on, or a refusal. */
export type ArmVerdict = ArmRefusal | { kind: "clear" };

/** A pull request's merge-queue ejection history, as it was read. */
export type EjectionRead = { ejection: QueueEjection };
