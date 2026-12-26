/**
 * Test support: the gate (`work-gate.ts`) run as a process on the reads a folder holds. It is the one program started: what it starts is answered inside it (`outcome-clock-gate-programs.test.support.ts`).
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OrgHealthOrder } from "../index.types.ts";
import type { GateOutput } from "./outcome-clock.types.ts";

const GATE_ENTRY = fileURLToPath(new URL("../../work-gate.ts", import.meta.url));
const PROGRAMS = new URL("./outcome-clock-gate-programs.test.support.ts", import.meta.url).href;

/**
 * Writes `reads` into `directory`, runs the gate on them with `directory` as HOME, and answers the orders it offered and what it said on stderr.
 * @param directory the folder the reads are written in
 * @param reads the text of each file `gh` answers from, by its name
 */
export function runGate(directory: string, reads: Record<string, string>): GateOutput {
  const files = Object.entries({ "calls.log": "", ...reads });
  for (const [name, text] of files) writeFileSync(join(directory, name), text);
  const ran = spawnSync(process.execPath, ["--import", PROGRAMS, GATE_ENTRY], { encoding: "utf8", env: { ...process.env, A11IGN_ORG_HEALTH_SUPPRESSION: "off", HOME: directory, OUTCOME_CLOCK_GATE: directory } });
  const orders = ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as OrgHealthOrder);
  return { orders, stderr: ran.stderr };
}
