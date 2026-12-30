// @ts-check
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry, PullRequest } from "../../queue/queue-entries-and-outcomes.ts";

/** The pool, run, open pull requests and login a kept sweep reads with. */
export type ReadOpenKeptInput = { ctx: PoolContext; entry: Entry; pulls: readonly PullRequest[]; self: string };

/** One open pull request and what the board read of it. */
export type OpenPull = Readonly<{ url: string; read: PullFeedback }>;
