/** The types of enrich-and-rerun.ts. */
import type { routeEngineer } from "../../routes/engineer-route-program.ts";
import type { Gh } from "../../ci/ci-failure-class.types.ts";
import type { rerunRedOn5xx } from "../../ci/ci-rerun-on-5xx.ts";
import type { redRunOfHead } from "../../ticket-port/ci-reads.ts";

/** The dependencies an order's enrichment shares: the host, the ledger, the project directory, and the GitHub runner. */
export type EnrichDependencies = { host: Parameters<typeof routeEngineer>[1]["host"]; ledgerPath: string; projectDir?: string; gh?: Gh };

/** The required check that is red: its repository, pull request number, and the first eight characters of its head. */
export type RedCheckRef = { repo: string; number: number; head8: string };

/** The seams and the settings a rerun of a red check goes through. */
export type RerunOptions = { gh: Gh; flags: { readonly enabled: boolean }; ledgerPath: string; now: number };

/** What a rerun gives the order: whether the jobs were rerun, and the note the order gains. */
export type RerunOutcome = { rerun: boolean; note: string };

/** The run of a red check that a rerun is made for. */
export type RedRun = NonNullable<ReturnType<typeof redRunOfHead>>;

/** The input of a rerun attempt: the red check, its run, and the GitHub runner. */
export type RerunAttempt = { red: RedCheckRef; seat: RedRun; gh: Gh };

/** The input of logging a rerun: the red check, its run, the decision, the ledger, and the time. */
export type RerunLogInput = { red: RedCheckRef; seat: RedRun; decision: ReturnType<typeof rerunRedOn5xx>; ledgerPath: string; now: number };

/** The input of writing one rerun's ledger line. */
export type RerunLedgerInput = { ledgerPath: string; now: number; runId: RedRun["runId"]; line: string };
