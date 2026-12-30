import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { ClosedWork } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Offering } from "../../../plugins/has-features.types.ts";
import type { Body, PullRef,PullRouteDependencies } from "../index.types.ts";

/** A code host that can close a pull request: it reads the pull request and what its branch holds, and closes it. */
export type ClosingHost = Offering<CodeHost, "readPullRecord" | "readOpenWork" | "closePull">;

/** {@link PullRouteDependencies} whose code host can close a pull request. */
export type ClosingDependencies = PullRouteDependencies & Readonly<{ codeHost: ClosingHost }>;

/** A close as it goes through its steps: the routes' dependencies, the request's body and ticket key, the pull request, and its successor when there is one. */
export type CloseInput = Readonly<{ deps: ClosingDependencies; body: Body; key: string; pull: PullRef; successor: PullRef | null }>;

/** What the carry-over was recorded under: its heading in the ticket's Decisions, and the work only the branch held. */
export type CarryOverResult = Readonly<{ work: ClosedWork; heading: string }>;

/** The heading a recorded decision answers with. */
export type RecordedHeading = { heading: string };

/** The work only an open pull request's branch holds. */
export type OpenWork = Readonly<{ work: ClosedWork }>;
