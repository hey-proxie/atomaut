/**
 * The triage record as the board calls it (HEY-675): each call of `triage-runs.ts` made on a thread of its own, so none of it holds the board's thread.
 */
import { once } from "node:events";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import type { RecordCalls, RecordReply } from "./triage-runs.types.ts";

/** The call named `name`, made on a thread. It throws what the call threw. */
const onThread = <Name extends keyof RecordCalls>(name: Name): RecordCalls[Name] => (async (...given: readonly unknown[]) => {
  const thread = new Worker(join(import.meta.dirname, "triage-runs-thread.ts"), { workerData: { name, given } });
  const [reply] = await once(thread, "message") as [RecordReply];
  if ("error" in reply) throw new Error(reply.error);
  return reply.value;
}) as RecordCalls[Name];

export const record: RecordCalls = {
  triageRecord: onThread("triageRecord"), recordTriage: onThread("recordTriage"), dropVerdicts: onThread("dropVerdicts"), interruptRuns: onThread("interruptRuns"),
  saveVerdicts: onThread("saveVerdicts"), saveFiling: onThread("saveFiling"), dropFiling: onThread("dropFiling"),
};
