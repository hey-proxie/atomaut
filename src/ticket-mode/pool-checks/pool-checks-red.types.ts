import type { FailingCheck } from "../../plugins/contracts/code-host.ts";
import type { ReadCheck } from "../pr-state-machine/red-check-transitions.types.ts";

/** The red checks of a head with their logs read, and those red where the run's files are not. */
export type RedChecks = Readonly<{ outside: readonly FailingCheck[]; checks: ReadCheck[] }>;
