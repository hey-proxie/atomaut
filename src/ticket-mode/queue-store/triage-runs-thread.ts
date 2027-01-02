/**
 * The thread one call of the triage record runs on (HEY-675): it does the call, on a connection of its own, posts what it answers and ends. SQLite is synchronous, so on the board's thread it would hold every request.
 */
import { parentPort, workerData } from "node:worker_threads";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { dropFiling, dropVerdicts, interruptRuns, recordTriage, saveFiling, saveVerdicts, triageRecord } from "./triage-runs.ts";
import type { AnyCall, RecordCall, RecordReply } from "./triage-runs.types.ts";

const CALLS = { triageRecord, recordTriage, dropVerdicts, interruptRuns, saveVerdicts, saveFiling, dropFiling };

const { name, given } = workerData as RecordCall;
const done = attempt(() => (CALLS[name] as AnyCall)(...given));
const reply: RecordReply = done.ok ? { value: done.value } : { error: messageOf(done.error) };
parentPort?.postMessage(reply);
