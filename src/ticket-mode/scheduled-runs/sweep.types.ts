import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { WorkflowStanding } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** What the sweep reads beside the code host: the repositories the board serves (`owner/name`), and where a line is said. A test gives its own. */
export type ScheduledReads = Readonly<{ repositories: (context: PoolContext) => Promise<readonly string[]>; say: (line: string) => void }>;

/** What one repository is read with: the board, its code host, where a line is said, and the repository (`owner/name`). */
export type RepositoryRead = Readonly<{ ctx: PoolContext; codeHost: CodeHost; say: ScheduledReads["say"]; repository: string }>;

/** Answers for one item of a list: a read that is awaited for each item in turn. */
export type ItemRead<Item, Answer> = (item: Item) => Promise<Answer>;

/** A workflow's standing when its newest run failed on the default branch. */
export type FailedStanding = Extract<WorkflowStanding, { kind: "failed" }>;
