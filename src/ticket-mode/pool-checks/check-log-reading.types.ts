// @ts-check

import type { PoolContext } from "../pool/pool-context.types.ts";
import type { FailingCheck } from "../../plugins/contracts/code-host.ts";
import type { ReadCheck } from "../pr-state-machine/pr-state-machine.ts";

/** Reads the text of a check's log into the line that says why it failed, or null. */
export type LogReader = (text: string) => string | null;

/** What reading a failing check's log takes: the pool, the check and where its log is. */
export type CheckFromLogInput = { ctx: PoolContext; check: FailingCheck; detailsUrl: string; causeOf: (log: string) => string | null; unread: ReadCheck; };
