// @ts-check
/** The types of the verifier and migration runs: what a verifier run ends on, and what a migration pass answers for each check. */
import type { PlannedCheck } from "./checks.types.ts";
import type { WaitsFor } from "./due/wait-event.types.ts";

/**
 * What a verifier run ends on: it saw the line hold, saw it not hold, found it no longer applies, or found this host lacks something the check needs (`cannot-run-here`, naming the capability in `needs`). The last is
 * a routing problem: it closes nothing, fails nothing and files no ticket of its own. A `read-again` says the data does not cover enough yet: it closes nothing either, and names when to look again (`readAgainAt`, in milliseconds), and may name the event that would settle it sooner (`waitsFor`).
 * The outcome is closed through the same route a person's close uses, so one set of rules governs every close.
 */
export type VerifyOutcome = Readonly<{ kind: "passed" | "failed" | "superseded"; evidence: string } | { kind: "cannot-run-here"; needs: string; evidence: string } | { kind: "read-again"; readAgainAt: number; evidence: string; waitsFor?: WaitsFor } | { kind: "needs-work"; ticket: string; evidence: string }>;

/** A verifier run's outcome that asks to be read again, with the time to read it at. */
export type ReadAgainOutcome = Extract<VerifyOutcome, { kind: "read-again" }>;

/** One check the migration pass answered: rewritten as a check of the org's own (a planned check), or marked superseded with a reason. */
export type MigrationEntry = Readonly<{ id: string } & ({ planned: PlannedCheck } | { superseded: string })>;
