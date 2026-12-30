/** The daemon's own `version` report: the two versions and the build it runs, or why the daemon could not be asked. */
import { join } from "node:path";

import type { Asker, Finding } from "../agents/codex-drift.types.ts";
import type { Repair } from "../plugins/manifest/doctor.types.ts";
import type { DaemonFacts, DaemonVersionsOfOptions, NotRunning, NotRunningOptions, ParsedVersionReport, RunningReading, RunningVersionsOptions } from "./daemon-report.types.ts";
import { CODEX_UPDATE_OWNER } from "./disagreement.ts";

/** The command that starts the daemon: the stopped daemon's repair, and the words its finding says. */
const DAEMON_START = ["app-server", "daemon", "start"] as const;

/** A host with no `codex` is left for a person: Codex has a pinned version, and installing it is a move of a pinned tool, which only its owner makes. */
const CODEX_INSTALL: Repair = { item: "frozen", says: `install Codex at its pin with ${CODEX_UPDATE_OWNER}` };

export function daemonVersionsOf({ home, asked }: DaemonVersionsOfOptions): RunningReading {
  const version = asked("codex", ["app-server", "daemon", "version"]);
  if ("absent" in version) return { findings: [codexNotFoundFinding(home)] };
  return runningVersions({ version, asked, unit: "codex" });
}

function codexNotFoundFinding(home: string): Finding {
  return { unit: "codex", problem: "CODEX NOT FOUND", manualFix: true, hostProgram: true, repair: CODEX_INSTALL,
    detail: `there is no \`codex\` on PATH=${process.env.PATH ?? ""} or in \`${join(home, ".local", "bin")}\`, so whether the CLI and the app-server `
      + "daemon agree is UNKNOWN rather than yes. A host that runs Codex reviewers needs it where the units' PATH finds it." };
}

/**
 * The daemon's version report, read: a `version` that failed, printed no JSON, or reported a daemon that is not running or no versions is the `findings` that say which; a daemon that
 * runs and reports both versions is its `versions`, the managed `codex` its build is.
 * @param need what the report is read with
 * @param need.version what `codex app-server daemon version` read, its absence already refused by the caller
 * @param need.asked the reader the check asked with
 * @param need.unit the finding's unit name
 * @returns the versions, or the findings
 */
function runningVersions({ version, asked, unit }: RunningVersionsOptions): RunningReading {
  const notRunning = (why: string): Finding[] => notRunningFinding({ unit, asked, why });
  if ("failure" in version) return { findings: notRunning(`failed (${version.failure})`) };
  const report = parsedVersionReport(version.text);
  if (report === null) return { findings: notRunning(`printed something that is not JSON (${JSON.stringify(version.text.slice(0, 80))})`) };
  return versionsOfDaemon(report.parsed, notRunning);
}

function parsedVersionReport(text: string): ParsedVersionReport | null {
  try {
    return { parsed: JSON.parse(text) };
  } catch {
    return null;
  }
}

function versionsOfDaemon(facts: DaemonFacts, notRunning: NotRunning): RunningReading {
  if (facts === null || typeof facts !== "object" || facts.status !== "running") return { findings: notRunning(`reports the daemon as ${JSON.stringify(facts?.status ?? null)}, not "running"`) };
  const { cliVersion, appServerVersion } = facts;
  if (typeof cliVersion !== "string" || typeof appServerVersion !== "string") return { findings: notRunning("did not report both `cliVersion` and `appServerVersion`") };
  return { versions: { cliVersion, appServerVersion, managedCodexPath: facts.managedCodexPath } };
}

/**
 * The finding that the daemon is not running: its `version` output said `why`, so its version and feature defaults were not read and whether it agrees with the CLI is UNKNOWN.
 * @param need what the finding names
 * @param need.unit the finding's unit name
 * @param need.asked the reader the check asked with, which the remedy starts the daemon through
 * @param need.why what the `version` output said
 * @returns the one finding
 */
function notRunningFinding({ unit, asked, why }: NotRunningOptions): Finding[] {
  return [{ unit, problem: "CODEX DAEMON NOT RUNNING", manualFix: true, repair: daemonStart(asked),
    detail: `\`codex app-server daemon version\` ${why}, so the daemon's version and feature defaults were not read and whether it agrees with `
      + `the CLI is UNKNOWN rather than yes. Start it with \`codex ${DAEMON_START.join(" ")}\` (this check starts nothing; \`host:check --fix\` does).` }];
}

/**
 * THE STOPPED DAEMON'S REPAIR: `codex app-server daemon start`, through `asked`, the same reader the check asked with, so it is the `codex` the check found and a test's `run` is the only program it reaches.
 * It never throws: a start that fails, or a `codex` that has gone, is its line.
 * @param asked the reader the check asked with
 */
function daemonStart(asked: Asker): Repair {
  const command = `codex ${DAEMON_START.join(" ")}`;
  return {
    says: `run \`${command}\``,
    run: async () => {
      const started = asked("codex", [...DAEMON_START]);
      if ("text" in started) return { ok: true, line: `\`${command}\` ran` };
      return { ok: false, line: `\`${command}\` ${"absent" in started ? "found no `codex`" : `failed: ${started.failure}`}` };
    },
  };
}
