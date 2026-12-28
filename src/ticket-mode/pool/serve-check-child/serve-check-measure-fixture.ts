/**
 * The program that stands for the board in the serve check's end-to-end test: a fresh Node, so the ledger sees its spawns (rstest's bundle would hide them from it). It runs the check as it was made before, in process, then as the
 * instance makes it now, and prints on its last line, for each, what it answered, the holds of its own loop and what the stand-ins noted in the log named by its first argument.
 */
import { readFileSync, rmSync } from "node:fs";

import { defaultServiceDependencies, reapplyServes, runWithin } from "../../../install/service.ts";
import { createBlockingLedger } from "../../instance-health/blocking-ledger.ts";
import { liveServeCheck } from "../pool-exposure.ts";
import type { Measured, MeasuredCheck } from "./serve-check-child.e2e.types.ts";
import { SERVE_CALL_MS } from "./serve-check-child.ts";

const log = process.argv[2];
const holds: string[] = [];
createBlockingLedger({ err: (line) => { holds.push(line); } }).install();

async function measured(check: MeasuredCheck): Promise<Measured> {
  holds.length = 0;
  rmSync(log, { force: true });
  const checks = await check();
  return { checks, holds: [...holds], calls: readFileSync(log, "utf8").trim().split("\n") };
}

const before = await measured(() => reapplyServes({ ...defaultServiceDependencies(), run: (file, arguments_) => runWithin(file, arguments_, SERVE_CALL_MS) }));
const after = await measured(liveServeCheck);
process.stdout.write(`\n${JSON.stringify({ before, after })}\n`);
