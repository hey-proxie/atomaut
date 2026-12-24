// @ts-check
/** The text of each service's launchd plist, systemd unit and timer, and the unit each service is written as. */
import { constants } from "node:os";
import { join } from "node:path";
import { HERDR_UNIT } from "../herdr/herdr-place.ts";
import { agentOrgHome } from "../paths.ts";
import { REFUSED_EXIT, REFUSED_EXIT_ENV } from "../refused-exit.ts";
import { memoryLines } from "../service-memory.ts";
import { ServiceRefusal } from "../service-refusal.ts";
import type { ServiceDeps, ServiceName, Unit, UnitSource } from "./service-types.ts";
import { programFor } from "./unit-programs.ts";

/**
 * The unit file that runs `name`. PURE over `deps`. REFUSES a platform with neither launchd nor systemd, and a service `programFor` refuses.
 * It is written here and not in `host-units.ts`, whose templates need a project's declaration and are all installed by `host:install`: a laptop has no project, and an org host must not start a board because a template appeared.
 */
export function unitFor(name: ServiceName, deps: ServiceDeps): Unit {
  if (deps.platform !== "darwin" && deps.platform !== "linux") {
    throw new ServiceRefusal(`atomaut runs its services under launchd (macOS) or systemd (Linux), and this machine is ${deps.platform}`);
  }
  const { description, argv, environment, workingDirectory, tool, everySeconds, ...beforeWrite } = programFor(name, deps);
  const log = join(agentOrgHome(deps.env, deps.home), "logs", `${name}.log`);
  if ([...argv, ...Object.values(environment), workingDirectory, log].some((value) => /[\n\r]/.test(value))) {
    throw new ServiceRefusal("a path holds a line break, which no unit file can carry");
  }
  const source: UnitSource = { description, argv, environment, workingDirectory, tool, everySeconds, log };
  return { ...(deps.platform === "darwin" ? launchdUnit(name, deps, source) : systemdUnit(name, deps, source)), ...beforeWrite };
}

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A systemd value in double quotes: `%` is a specifier, `$` a variable, and `\` and `"` are the quoting's own.
 * @param text the value to write in quotes
 */
const systemdQuoted = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
/** A systemd path with no quotes, as `WorkingDirectory=` takes it: systemd reads a quote as part of the path and refuses the unit. Only `%` is a specifier there.
 * @param text the path to write
 */
const systemdPath = (text: string) => text.replace(/%/g, "%%");

/** The unit's place in the manager's namespace: `gui/<uid>/<label>` for launchd.
 * @param unit the unit, whose id names its label
 * @param deps the machine, whose uid names the user's domain
 */
export const launchdTarget = (unit: Unit, deps: ServiceDeps) => `gui/${deps.uid}/${unit.id}`;

/** The services the instance's unit and the terminal's `Want=` and start after: starting either starts herdr, and a restart of either leaves it alone. */
const NEEDS_HERDR: readonly ServiceName[] = ["instance", "terminal"];

type PlistSource = { id: string; argv: string[]; variables: Record<string, string>; workingDirectory: string; everySeconds: number | null; log: string };

const PLIST_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
`;

const DAEMON_SCHEDULE = `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>`;

/** The launchd plist for `name`. PURE over `deps`. A `tool` daemon's asks `bin.ts` to exit 0 on a refusal, which is how launchd is told not to restart it (`refused-exit.ts`).
 * A daemon starts at load and again after a crash; an interval job runs every `everySeconds` and not at load, so a login is not an update.
 * @param name the service
 * @param deps the machine
 * @param source what the unit runs, and its log file
 * @param source.argv the command line
 * @param source.environment the variables it is given
 * @param source.workingDirectory the folder it starts in
 * @param source.tool whether it runs `atomaut`
 * @param source.everySeconds the interval in seconds, or null for a daemon
 * @param source.log the file its output is appended to
 */
function launchdUnit(name: ServiceName, deps: ServiceDeps, { argv, environment, workingDirectory, tool, everySeconds, log }: UnitSource): Unit {
  const id = `io.github.atomaut.${name}`;
  const variables = tool && everySeconds === null ? { ...environment, [REFUSED_EXIT_ENV]: "0" } : environment;
  const text = launchdPlist({ id, argv, variables, workingDirectory, everySeconds, log });
  return { manager: "launchd", id, path: join(deps.home, "Library", "LaunchAgents", `${id}.plist`), text, log, companion: null, interval: everySeconds !== null };
}

function launchdPlist(source: PlistSource): string {
  return `${launchdPreamble(source)}${launchdEnvironment(source)}${launchdSchedule(source.everySeconds)}
  <key>StandardOutPath</key>
  <string>${escapeXml(source.log)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(source.log)}</string>
</dict>
</plist>
`;
}

function launchdPreamble({ id, argv }: PlistSource): string {
  return `${PLIST_HEAD}  <key>Label</key>
  <string>${id}</string>
  <key>ProgramArguments</key>
  <array>
${argv.map((value) => `    <string>${escapeXml(value)}</string>`).join("\n")}
  </array>
`;
}

function launchdEnvironment({ variables, workingDirectory }: PlistSource): string {
  const env = Object.entries(variables).map(([key, value]) => `    <key>${key}</key>\n    <string>${escapeXml(value)}</string>`).join("\n");
  return `  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>WorkingDirectory</key>
  <string>${escapeXml(workingDirectory)}</string>
`;
}

function launchdSchedule(everySeconds: number | null): string {
  return everySeconds === null ? DAEMON_SCHEDULE : intervalSchedule(everySeconds);
}

function intervalSchedule(everySeconds: number): string {
  return `  <key>StartInterval</key>
  <integer>${everySeconds}</integer>
  <key>RunAtLoad</key>
  <false/>`;
}

/**
 * The services whose systemd units read the host's Claude token (HEY-120): herdr, whose panes the workers' `claude` inherits, and the instance, whose own `claude auth status` and probe must see the same login. The file is optional
 * (the leading `-`), so a host with no token starts as it did; it is read by systemd as the user's, and its value is never an `Environment=` line, an argument or anything this file writes. launchd units are not changed.
 */
export const CLAUDE_ENV_UNITS: readonly ServiceName[] = ["herdr", "instance"];
export const CLAUDE_ENV_LINE = "EnvironmentFile=-%h/.config/agent-org/claude.env";

/** Where the systemd units of the person `deps` acts for are. */
export const systemdUserDir = (deps: ServiceDeps): string => join(deps.home, ".config", "systemd", "user");

/**
 * A stopped instance or ui exits 128 + SIGTERM (`server.ts`), which systemd records as a failed unit, so that every update counted as one (HEY-289). The first line makes it a success; the second keeps
 * a stop that nobody asked systemd for restarted, as it was.
 */
const CLEAN_STOP_EXIT = 128 + constants.signals.SIGTERM;
const CLEAN_STOP_LINES = `SuccessExitStatus=${CLEAN_STOP_EXIT}\nRestartForceExitStatus=${CLEAN_STOP_EXIT}\n`;

/** The restart limit of a unit (HEY-296): 20 starts in an hour, then it stays failed. systemd's default, 5 in 10 s, is never reached at `RestartSec=10`. */
const RESTART_LIMIT_LINES = "StartLimitIntervalSec=3600\nStartLimitBurst=20\n";

/** The services that must never stop trying, each with the reason its unit states. */
const ENDLESS_RESTARTS: Readonly<Partial<Record<ServiceName, string>>> = {
  herdr: "it holds every worker's pane",
  instance: "it reports the other units' failures, and it already stops on a refusal",
};

/** The `[Unit]` lines that limit the restarts of `name`, or say why it has no limit. */
const restartLimitLines = (name: ServiceName): string =>
  Object.hasOwn(ENDLESS_RESTARTS, name) ? `# ENDLESS RESTARTS: ${ENDLESS_RESTARTS[name]}\nStartLimitIntervalSec=0\n` : RESTART_LIMIT_LINES;

/** The systemd units for `name`: a service that restarts on failure, or a oneshot service with the timer that starts it. PURE over `deps`.
 * The instance and the terminal only `Wants=` herdr and start after it, since systemd carries a restart only through `Requires=`, `BindsTo=` and `PartOf=`, so a restart of either leaves herdr running.
 * @param name the service
 * @param deps the machine
 * @param source what the unit runs
 * @param source.description the unit's description
 * @param source.argv the command line
 * @param source.environment the variables it is given
 * @param source.workingDirectory the folder it starts in
 * @param source.tool whether it runs `atomaut`
 * @param source.everySeconds the interval in seconds, or null for a daemon
 */
function systemdUnit(name: ServiceName, deps: ServiceDeps, source: UnitSource): Unit {
  const { description, tool, everySeconds } = source;
  const dir = systemdUserDir(deps);
  const service = `atomaut-${name}.service`;
  const memory = memoryLines(name);
  const body = systemdBody(name, source);
  if (everySeconds !== null) return timerUnit({ name, dir, service, description, body });
  const exitComment = tool ? `# Exit ${REFUSED_EXIT} is a refusal (a host file that does not parse, a port in use), which a restart does not mend.\n` : "";
  const preventLine = tool ? `RestartPreventExitStatus=${REFUSED_EXIT}\n${CLEAN_STOP_LINES}` : "";
  const text = `${systemdUnitSection(name, description)}${systemdServiceSection({ body, memory, exitComment, preventLine })}${SYSTEMD_INSTALL}`;
  return { manager: "systemd", id: service, path: join(dir, service), text, log: null, companion: null, interval: false };
}

const SYSTEMD_INSTALL = "[Install]\nWantedBy=default.target\n";

function systemdBody(name: ServiceName, { argv, environment, workingDirectory }: UnitSource): string {
  return `WorkingDirectory=${systemdPath(workingDirectory)}
ExecStart=${argv.map(systemdQuoted).join(" ")}
${Object.entries(environment).map(([key, value]) => `Environment=${systemdQuoted(`${key}=${value}`)}`).join("\n")}${CLAUDE_ENV_UNITS.includes(name) ? `\n${CLAUDE_ENV_LINE}` : ""}`;
}

function systemdUnitSection(name: ServiceName, description: string): string {
  const herdr = NEEDS_HERDR.includes(name) ? `Wants=${HERDR_UNIT.systemd}\n` : "";
  return `[Unit]
Description=${description}
${herdr}After=network-online.target${herdr === "" ? "" : ` ${HERDR_UNIT.systemd}`}
${restartLimitLines(name)}
`;
}

function systemdServiceSection({ body, memory, exitComment, preventLine }: { body: string; memory: string; exitComment: string; preventLine: string }): string {
  return `[Service]
Type=simple
${body}${memory === "" ? "" : `\n${memory}`}
${exitComment}Restart=on-failure
RestartSec=10
${preventLine}
`;
}

/** What a systemd timer and the oneshot service it starts are written from: the unit directory, the service's file name, and the lines of its `[Service]` section that say what it runs. */
type TimerSource = Readonly<{ name: ServiceName; dir: string; service: string; description: string; body: string }>;

/** A timer and the oneshot service it starts, from `source`. `OnCalendar` with `Persistent` runs a missed run once the machine is up again. */
function timerUnit(source: TimerSource): Unit {
  const { name, dir, service } = source;
  const timer = `atomaut-${name}.timer`;
  const companion = { path: join(dir, service), text: oneshotText(source) };
  return { manager: "systemd", id: timer, path: join(dir, timer), text: timerText(source), log: null, companion, interval: true };
}

/**
 * The oneshot service of the timer for `name`, with its `description` and `body`. The watchdog runs every minute, on the minute, and a run that hangs is ended by systemd: a probe waits 30 s at most, so
 * ninety seconds is a run that is stuck. A missed minute is not made up (`Persistent` is off).
 */
function oneshotText({ name, description, body }: TimerSource): string {
  return `[Unit]
Description=${description}

[Service]
Type=oneshot
${name === "watchdog" ? "TimeoutStartSec=90\n" : ""}${body}
`;
}

function timerText({ name, description, service }: TimerSource): string {
  const schedule = name === "watchdog" ? "OnCalendar=minutely\nAccuracySec=1s\nRandomizedDelaySec=0\nPersistent=false" : "OnCalendar=*:0/10\nRandomizedDelaySec=60\nPersistent=true";
  return `[Unit]
Description=${description}

[Timer]
${schedule}
Unit=${service}

[Install]
WantedBy=timers.target
`;
}
