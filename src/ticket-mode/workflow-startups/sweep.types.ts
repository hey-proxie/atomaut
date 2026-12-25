import type { StuckWorkflow } from "./detect.types.ts";

import { type PoolContext } from "../pool/pool-context.ts";
import { type StartupsRecord } from "./state.types.ts";
import { type CodeHost } from "../../plugins/contracts/code-host.ts";

/** What the sweep reads beside the code host: the repositories the board serves (`owner/name`), and where a line is said. A test gives its own. */
export type StartupReads = Readonly<{ repositories: (context: PoolContext) => Promise<readonly string[]>; say: (line: string) => void }>;

/** What one read takes a repository with: the board, the reads, and the record as it was `before` the read. */
export type RepositoryRead = Readonly<{ ctx: PoolContext; reads: StartupReads; before: StartupsRecord }>;

/** What a check of stuck triggers against their files is made with: the code host, the repository (`owner/name`), and the triggers a read of it reported `previous`ly. */
export type FileCheck = Readonly<{ codeHost: Pick<CodeHost, "readRepoPath">; repository: string; previous: readonly StuckWorkflow[] }>;

/** Lists the repositories a board serves. */
export type RepositoryList = () => Promise<readonly string[]>;

/** What a repository's read keeps of its stuck workflows, and the lines it says. */
export type StuckReport = { kept: StuckWorkflow[]; lines: string[] };
