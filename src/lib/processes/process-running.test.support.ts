/** Whether a process a test started still runs, for a test that waits for its end. */
import { readFileSync } from "node:fs";

import { attempt } from "../attempt.ts";
import type { ProcessStatRead } from "./process-running.types.ts";

/** What the kernel answers for a process that is gone: before its file is opened, and between the open and the read. */
const GONE = new Set<string | undefined>(["ENOENT", "ESRCH"]);

/** The state after the name, which is in the last pair of parentheses: the name itself may hold any text. */
const ENDED = /\) [ZX] [^)]*$/;

/** Whether the process `pid` runs: one that has ended and waits for its parent does not. `readStat` reads its state; a read that fails for another reason than its end is thrown. */
export function isProcessRunning(pid: number, readStat: ProcessStatRead = () => readFileSync(`/proc/${pid}/stat`, "utf8")): boolean {
  const stat = attempt(readStat);
  if (stat.ok) return !ENDED.test(stat.value);
  if (GONE.has((stat.error as NodeJS.ErrnoException).code)) return false;
  throw stat.error;
}
