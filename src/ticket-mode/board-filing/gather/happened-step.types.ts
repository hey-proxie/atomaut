import type { CodeHost } from "../../../plugins/contracts/code-host.ts";
import type { RunEvent } from "../../queue/run-log.ts";

/** What the reads need: the run log by ticket key, the code host, and the folder of the installed release. */
export type StepReads = Readonly<{ runLog: Readonly<Record<string, readonly RunEvent[]>>; codeHost: Pick<CodeHost, "readPullMerge">; toolRoot: () => string }>;
