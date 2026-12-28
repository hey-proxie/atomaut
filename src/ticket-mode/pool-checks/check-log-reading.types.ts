// @ts-check

import type { FailingCheck } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReadCheck } from "../pr-state-machine/red-check-transitions.types.ts";

/** Reads the text of a check's log into the line that says why it failed, or null. */
export type LogReader = (text: string) => string | null;

/** What reading a failing check's log takes: the pool, the check and where its log is. */
export type CheckFromLogInput = { ctx: PoolContext; check: FailingCheck; detailsUrl: string; causeOf: (log: string) => string | null; unread: ReadCheck; onNoAnswer: CheckLogRead["onNoAnswer"] };

/** A read of one check's log: the pool, the check, what says why a log shows the infrastructure, and who is told of a read with no answer. */
export type CheckLogRead = { ctx: PoolContext; check: FailingCheck; causeOf: LogReader; onNoAnswer?: (why: string) => void };
