#!/usr/bin/env node
// @ts-check
// command: doctor -- check an install: Node, the launcher on PATH, the host file, herdr, the tracker key, Linear's MCP and each service, each with its fix
//
// EACH CHECK SAYS WHAT IT FOUND AND, WHEN IT FAILED, THE ONE THING TO DO. `node` is the one on PATH, because that is the one the launcher runs, and
// not the one running this. The tracker key is read to prove it is there, and never printed. A service is asked twice: whether it is registered,
// and whether its port answers, because a registered service can still be a crashed one. A unit systemd refuses to load (`bad-setting`, A11-67)
// is said with the line systemd refused, because `is-active` reads it only as stopped.
//
// THE WEB TERMINAL (A11-66) is checked as the board uses it: `tickets.terminal` is set and on this machine's loopback, the terminal service is
// registered, and herdr web ui answers `/api/health` on the port that address names. A `tickets.terminal` served by another machine is that
// machine's to check. Linear's MCP (A11-71) is read from `claude mcp list`, which connects to each server, so "connected" is a real answer.
// The auto-update service is checked for being registered: it runs every ten minutes, so it has no port.
// HERDR HAS A SERVICE OF ITS OWN (A11-169): "herdr scope" passes when the server of the tickets session runs in it, and fails when it is inside the instance's cgroup or the old transient scope, with `atomaut start herdr --move`.
// Each live or parked run is listed with the version of atomaut it started on, beside the instance's.
// EACH PLUGIN `tickets.plugins` NAMES (A11-140) is checked as a worker's session gets it: it loads, and its declared contract matches the host's keys.
//
// This file is the command. The rows are in `doctor/`, one file per thing checked, and `doctor/diagnose.ts` puts them in order.

import { parseArgs } from "node:util";
import { defaultDoctorDeps } from "./doctor/machine-deps.ts";
import { diagnose } from "./doctor/diagnose.ts";
import { report } from "./doctor/report.ts";
import type { DoctorDeps } from "./doctor/doctor-deps.ts";
import { repairAll } from "./doctor-repair.ts";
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
