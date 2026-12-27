import type { rows } from "../../../plugins/rows.ts";
import type { GhRunInRepository, LineSink } from "../../index.types.ts";

/** How a `ghWithin` runner is set up: whether `gh`'s stderr is captured on the error, and where a cut is told. */
export type GhWithinOptions = { stdio?: "pipe"; log?: LineSink; };

/** A `gh` call that was cut at its time bound: the error it threw, the call's arguments, the repository it named, the bound and where the cut is told. */
export type CutCall = { error: unknown; commandArguments: string[]; repository: string | undefined; timeoutMs: number; log: LineSink; };

/** An error that may carry a `code`, such as the one `execFileSync` throws when a call is cut. */
export type CodedError = { code?: string; };

/** A runner built for one code host, kept for as long as that host is the one in use. */
export type StartedRunner = { host: ReturnType<typeof rows>; run: GhRunInRepository; };
