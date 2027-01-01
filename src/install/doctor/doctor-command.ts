/** `atomaut doctor`: the report on this install, its repairs, and with `--instructions` the audit of the repository's written rules in the report's place. */
import { parseArgs } from "node:util";

import { CommandStopError } from "../../lib/processes/command-end.ts";
import type { DoctorOptions, RepairFailingRowsOptions } from "../doctor.types.ts";
import { readLiveRuns } from "../instance-queue.ts";
import { diagnose } from "./diagnose.ts";
import type { DoctorEnd, MachineReader } from "./doctor-command.types.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import { repairAll } from "./doctor-repair.ts";
import { defaultDoctorDependencies } from "./machine-dependencies.ts";
import { report } from "./report.ts";

const USAGE = 2;
const OPTIONS = { fix: { type: "boolean" }, "dry-run": { type: "boolean" }, instructions: { type: "boolean" }, json: { type: "boolean" } } as const;

/**
 * Runs `doctor` as its options say, and sets the exit code. Options that do not go together stop it.
 * @param commandArguments the words after `doctor`
 * @param machine answers what the report reads of this machine
 */
export async function doctorCommand(commandArguments: string[], machine: MachineReader = defaultDoctorDependencies): Promise<DoctorEnd> {
  const { values } = parseArgs({ args: commandArguments, options: OPTIONS, strict: true });
  const refusal = optionRefusal(values);
  if (refusal !== null) throw new CommandStopError(`doctor: ${refusal}`, USAGE);
  return values.instructions === true ? instructionReport(values) : installReport(values, machine());
}

/**
 * Why these options do not go together, or null when they do.
 * @param values the options given
 */
function optionRefusal(values: DoctorOptions): string | null {
  if (values["dry-run"] === true && values.fix !== true) return "--dry-run says what --fix would repair, so it needs --fix";
  if (values.instructions === true && values.fix === true) return "--instructions only reads, so it takes no --fix";
  if (values.json === true && values.instructions !== true) return "--json is the output of --instructions, so it needs it";
  return null;
}

/**
 * The audit, which is loaded only when asked for: it brings the TypeScript compiler with it.
 * @param values the options given
 * @param values.json whether to print the audit as JSON
 */
async function instructionReport({ json }: DoctorOptions): Promise<DoctorEnd> {
  const { instructionAuditCommand } = await import("../instruction-audit/instruction-audit.ts");
  process.exitCode = await instructionAuditCommand(process.cwd(), { format: json === true ? "json" : "text" });
  return "when idle";
}

async function installReport(values: DoctorOptions, dependencies: DoctorDependencies): Promise<DoctorEnd> {
  if (values.fix === true) await repairFailingRows(dependencies, { dryRun: values["dry-run"] === true });
  if (values["dry-run"] === true) return "now";
  const checks = await diagnose(dependencies);
  console.log(report(checks));
  process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
  return "when idle";
}

/**
 * A11-500: the repair of every failing row of `dependencies`, after which the caller diagnoses again for the report; with `dryRun` it says what it would repair, and the caller reports nothing. A queue that cannot be read is taken as live, so the herdr move waits.
 * @param dependencies the doctor's dependencies, whose failing rows are repaired
 * @param options whether the repair only says what it would repair
 * @param options.dryRun whether the repair only says what it would repair
 */
async function repairFailingRows(dependencies: DoctorDependencies, { dryRun }: RepairFailingRowsOptions): Promise<void> {
  const lines = await repairAll(await diagnose(dependencies), { context: "doctor", dryRun, runsLive: () => (readLiveRuns() ?? 1) > 0 });
  console.log(lines.length === 0 ? "nothing to repair" : lines.join("\n"));}
