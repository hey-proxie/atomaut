#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: doctor -- check an install: Node, the launcher on PATH, the host file, herdr, the tracker key, Linear's MCP and each service, each with its fix

import { parseArgs } from "node:util";
import { defaultDoctorDeps } from "./doctor/machine-deps.ts";
import { diagnose } from "./doctor/diagnose.ts";
import { report } from "./doctor/report.ts";
import type { DoctorDeps } from "./doctor/doctor-deps.ts";
import { repairAll } from "./doctor/doctor-repair.ts";
import { readLiveRuns } from "./instance-queue.ts";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";

/** `atomaut doctor`: the report, after the repairs when `--fix` asks for them. */
async function doctorCommand(): Promise<void> {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { fix: { type: "boolean" }, "dry-run": { type: "boolean" } }, strict: true });
  if (values["dry-run"] === true && values.fix !== true) {
    console.error("doctor: --dry-run says what --fix would repair, so it needs --fix");
    process.exit(2);
  }
  const deps = defaultDoctorDeps();
  if (values.fix === true) await repairFailingRows(deps, { dryRun: values["dry-run"] === true });
  const checks = await diagnose(deps);
  console.log(report(checks));
  process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
}

/** A11-500: the repair of every failing row of `deps`, after which the caller diagnoses again for the report; with `dryRun` the process ends here. A queue that cannot be read is taken as live, so the herdr move waits. */
async function repairFailingRows(deps: DoctorDeps, { dryRun }: { dryRun: boolean }): Promise<void> {
  const lines = await repairAll(await diagnose(deps), { context: "doctor", dryRun, runsLive: () => (readLiveRuns() ?? 1) > 0 });
  console.log(lines.length === 0 ? "nothing to repair" : lines.join("\n"));
  if (dryRun) process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await doctorCommand();
}
