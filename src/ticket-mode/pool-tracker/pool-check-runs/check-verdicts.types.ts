import type { VerifyOutcome } from "../../after-merge/verify.types.ts";
import type { CheckRunner } from "../../after-merge/verify/capability.types.ts";

/** A verdict that leaves its check open, and the time it is recorded at. */
export type OpenVerdict = Readonly<{ id: string; verdict: Extract<VerifyOutcome, { kind: "cannot-run-here" | "read-again" | "needs-work" }>; now: number; runnersFor: (capability: string) => readonly CheckRunner[] }>;
