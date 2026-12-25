import type { Budget } from "../../../gh/gh-conditional.ts";
import type { rows } from "../../../plugins/rows.ts";
import type { GhRunInRepository, LineSink } from "../../index.types.ts";

/** How a `ghWithin` runner is set up: whether `gh`'s stderr is captured on the error, and where a cut is told. */
export type GhWithinOptions = { stdio?: "pipe"; log?: LineSink; };

/** The repository every `gh` call is aimed at right now, held as a field so no top-level variable is reassigned. */
export type AimedRepository = { repository: string | undefined; };

/** A `gh` call that was cut at its time bound: the error it threw, the call's arguments, the bound and where the cut is told. */
export type CutCall = { error: unknown; commandArguments: string[]; timeoutMs: number; log: LineSink; };

/** An error that may carry a `code`, such as the one `execFileSync` throws when a call is cut. */
export type CodedError = { code?: string; };

/** A runner built for one code host, kept for as long as that host is the one in use. */
export type StartedRunner = { host: ReturnType<typeof rows>; run: GhRunInRepository; };

/** A callback whose result is read while a repository is aimed. */
export type RepositoryRead<T> = () => T;

/** The tick's GraphQL budget as the gate holds it, or `null` when no tick holds one. */
export type HeldBudgetScope = { budget: Budget | null; };
