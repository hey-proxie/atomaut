import type { CodeHost, PullFeedback } from "../../plugins/contracts/code-host.ts";
export /** An open pull request no ticket holds, at `url`, and what the board read of it (`read`). */
type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

export /** The code host's whole-run rerun, answering the refusal's text or null when it took the run. */
type RerunRuns = NonNullable<CodeHost["rerunRuns"]>;

export /** The case the board answers: the pull request, its `head`, the cancelled `runs` that block it there, and the host's `rerunRuns`, bound to it. */
type Case = OpenPull & Readonly<{ head: string; runs: readonly string[]; rerunRuns: RerunRuns }>;
