/**
 * A leaf that imports only `node:` modules and one type, as `host-pnpm.ts` does: `host-units.ts` resolves the project it serves when it is imported, so a check that needs only a binary's output and a config file can be asked without one.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Repair } from "../plugins/manifest.types.ts";

/** The fields of `host-units.ts`'s `Finding` this check sets, declared here so the leaf names no module that resolves a project. */
type Finding = { unit: string, problem: string, detail: string, manualFix?: boolean, hostProgram?: boolean, repair?: Repair };

type DaemonFacts = { status?: unknown, cliVersion?: unknown, appServerVersion?: unknown, managedCodexPath?: unknown };

/** The finding's problem when the client and the daemon are two builds that disagree on a version or a default no config declares. */
export const CLIENT_DAEMON_DISAGREE = "CODEX CLIENT AND DAEMON DISAGREE";

/** The command that owns every Codex and Claude Code version move: the finding names it, so whoever reads the drift knows what to run. */
export const CODEX_UPDATE_OWNER = "`atomaut agent-tool:update`";

/** How long one read of `codex` may take: the check runs under the tick, and a wedged daemon must not hold it. */
const CODEX_READ_TIMEOUT_MS = 10_000;

/** The command that starts the daemon: the stopped daemon's repair, and the words its finding says. */
const DAEMON_START = ["app-server", "daemon", "start"] as const;

/** A host with no `codex` is left for a person: Codex has a pinned version, and installing it is a move of a pinned tool, which only its owner makes. */
const CODEX_INSTALL: Repair = { item: "frozen", says: `install Codex at its pin with ${CODEX_UPDATE_OWNER}` };

/**
 * What a failed read said: the errno code when there is one, else the message's first line.
 * @param cause the error the failed read threw
 */
const causeOf = (cause: unknown): string => {
  const { code, message, stderr } = cause as { code?: unknown, message?: string, stderr?: unknown };
  const said = String(stderr ?? "").trim() || String(message ?? cause).split("\n")[0];
  return typeof code === "string" ? `${code}: ${said}` : said;
};

/**
 * Do the Codex CLI and the Codex daemon agree? They are two programs on two release schedules: the daemon updates itself while the CLI stays where it was installed, so builds a few releases apart can disagree on feature defaults.
 * It only reads and never writes: declaring a flag is a ruling for a person, so the remedy names the line to add. The daemon's build is the `managedCodexPath` its own `version` output names, so a daemon on a release this check has never seen is still asked.
 * @param deps the host's home and the two readers
 * @param deps.home the host's home, which this leaf does not resolve itself
 * @param deps.run returns a program's stdout and throws as `execFileSync` does (`code: "ENOENT"` for a program that is not there)
 * @param deps.readCodexConfig reads the text of the Codex config file at a path, from the file system by default
 */
export function codexClientDaemonDrift({ home, run = runProgram, readCodexConfig = (path: string) => readFileSync(path, "utf8") }: {
  home: string; run?: (program: string, args: string[]) => string; readCodexConfig?: (path: string) => string;
}): Finding[] {
  const config = join(home, ".codex", "config.toml");
  const asked = askerFor(home, run);

  const running = daemonVersionsOf({ home, asked });
  if ("findings" in running) return running.findings;
  const { cliVersion, appServerVersion, managedCodexPath } = running.versions;

  const { client, daemon } = featureDefaultsOfBuilds({ asked, home, managedCodexPath });
  const { declared, configNote, configFinding } = readDeclaredFeatures(config, readCodexConfig);
  return driftFindings({ unit: "codex", config, configNote, configFinding, client, daemon, declared, cliVersion, appServerVersion });
}

function featureDefaultsOfBuilds({ asked, home, managedCodexPath }: { asked: ReturnType<typeof askerFor>; home: string; managedCodexPath: unknown; }): { client: Map<string, boolean> | Finding; daemon: Map<string, boolean> | Finding; } {
  const client = featureDefaultsOf("CLI", asked("codex", ["features", "list"]));
  const daemon = featureDefaultsOf("daemon", asked(daemonProgramOf(home, managedCodexPath), ["features", "list"]));
  return { client, daemon };
}

function daemonVersionsOf({ home, asked }: { home: string; asked: ReturnType<typeof askerFor>; }): ReturnType<typeof runningVersions> {
  const version = asked("codex", ["app-server", "daemon", "version"]);
  if ("absent" in version) return { findings: [codexNotFoundFinding(home)] };
  return runningVersions({ version, asked, unit: "codex" });
}

function codexNotFoundFinding(home: string): Finding {
  return { unit: "codex", problem: "CODEX NOT FOUND", manualFix: true, hostProgram: true, repair: CODEX_INSTALL,
    detail: `there is no \`codex\` on PATH=${process.env.PATH ?? ""} or in \`${join(home, ".local", "bin")}\`, so whether the CLI and the app-server `
      + "daemon agree is UNKNOWN rather than yes. A host that runs Codex reviewers needs it where the units' PATH finds it." };
}

function daemonProgramOf(home: string, managedCodexPath: unknown): string {
  return typeof managedCodexPath === "string" && managedCodexPath !== ""
    ? managedCodexPath : join(home, ".codex", "packages", "app-server-daemon", "current", "bin", "codex");
}

function featureDefaultsOf(who: string, read: ReturnType<ReturnType<typeof askerFor>>): Map<string, boolean> | Finding {
  if ("text" in read) return codexFeatureDefaults(read.text);
  return { unit: "codex", problem: "CODEX FEATURES UNREADABLE", manualFix: true,
    detail: `\`features list\` of the ${who} build ${"absent" in read ? "is not there" : `failed (${read.failure})`}, so its feature `
      + "defaults were not read and whether they agree is UNKNOWN rather than yes." };
}

function driftFindings({ unit, config, configNote, configFinding, client, daemon, declared, cliVersion, appServerVersion }: { unit: string; config: string; configNote: string; configFinding: Finding | null; client: Map<string, boolean> | Finding; daemon: Map<string, boolean> | Finding; declared: Set<string>; cliVersion: string; appServerVersion: string; }): Finding[] {
  const findings: Finding[] = [client, daemon].filter((one): one is Finding => !(one instanceof Map));
  if (configFinding !== null) findings.push(configFinding);
  const undeclared = differingDefaults({ client, daemon }).filter(({ flag }) => !declared.has(flag));
  const skew = cliVersion !== appServerVersion;
  if (owesDisagreement({ skew, configFinding, undeclared })) {
    findings.unshift(disagreementFinding({ unit, config, configNote, skew, cliVersion, appServerVersion, undeclared, configReadable: configFinding === null }));
  }
  return findings;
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
function runningVersions({ version, asked, unit }: { version: { text: string } | { failure: string; }; asked: ReturnType<typeof askerFor>; unit: string; }): { versions: { cliVersion: string; appServerVersion: string; managedCodexPath: unknown; }; } | { findings: Finding[]; } {
  const notRunning = (why: string): Finding[] => notRunningFinding({ unit, asked, why });
  if ("failure" in version) return { findings: notRunning(`failed (${version.failure})`) };
  const report = parsedVersionReport(version.text);
  if (report === null) return { findings: notRunning(`printed something that is not JSON (${JSON.stringify(version.text.slice(0, 80))})`) };
  return versionsOfDaemon(report.parsed, notRunning);
}

function parsedVersionReport(text: string): { parsed: DaemonFacts } | null {
  try {
    return { parsed: JSON.parse(text) };
  } catch {
    return null;
  }
}

function versionsOfDaemon(facts: DaemonFacts, notRunning: (why: string) => Finding[]): { versions: { cliVersion: string; appServerVersion: string; managedCodexPath: unknown; }; } | { findings: Finding[]; } {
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
function notRunningFinding({ unit, asked, why }: { unit: string; asked: ReturnType<typeof askerFor>; why: string; }): Finding[] {
  return [{ unit, problem: "CODEX DAEMON NOT RUNNING", manualFix: true, repair: daemonStart(asked),
    detail: `\`codex app-server daemon version\` ${why}, so the daemon's version and feature defaults were not read and whether it agrees with `
      + `the CLI is UNKNOWN rather than yes. Start it with \`codex ${DAEMON_START.join(" ")}\` (this check starts nothing; \`host:check --fix\` does).` }];
}

/**
 * The feature defaults the client and the daemon both hold and hold differently, the client's first: a flag one build does not list is not a disagreement.
 * @param need whose defaults are compared
 * @param need.client the CLI's feature defaults, or its unreadable finding
 * @param need.daemon the daemon's feature defaults, or its unreadable finding
 * @returns the differing defaults
 */
function differingDefaults({ client, daemon }: { client: Map<string, boolean> | Finding; daemon: Map<string, boolean> | Finding; }): { flag: string; client: boolean; daemon: boolean; }[] {
  const differing: { flag: string; client: boolean; daemon: boolean; }[] = [];
  if (client instanceof Map && daemon instanceof Map) noteDifferingFlags({ client, daemon, differing });
  return differing;
}

function noteDifferingFlags({ client, daemon, differing }: { client: Map<string, boolean>; daemon: Map<string, boolean>; differing: { flag: string; client: boolean; daemon: boolean; }[] }): void {
  for (const [flag, clientDefault] of [...client].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const daemonDefault = daemon.get(flag);
    if (daemonDefault !== undefined && daemonDefault !== clientDefault) differing.push({ flag, client: clientDefault, daemon: daemonDefault });
  }
}

/**
 * Whether the drift check owes its disagreement finding: the CLI's and the app-server daemon's versions skew, or
 * the config was readable and holds disagreeing features that were never declared.
 * @param seams the two versions, the config's finding and the undeclared features the condition judges
 * @param seams.skew whether the CLI's and the app-server's versions differ
 * @param seams.configFinding the config's finding, when reading the config found one
 * @param seams.undeclared the disagreeing features that were never declared
 * @returns whether the disagreement finding is owed
 */
function owesDisagreement(seams: { skew: boolean, configFinding: Finding | null, undeclared: { flag: string }[] }): boolean {
  return seams.skew || (seams.configFinding === null && seams.undeclared.length > 0);
}

/**
 * THE FEATURE DEFAULTS A `codex features list` PRINTS: `<name>  <stage>  <default>`, the stage being one or two words
 * (`stable`, `under development`), so the name is the first token and the default the LAST. A line whose last token is
 * not `true` or `false` is not a feature and is skipped.
 * @param text the output of `codex features list`
 */
export function codexFeatureDefaults(text: string): Map<string, boolean> {
  const defaults = new Map<string, boolean>();
  for (const line of text.split("\n")) {
    const setting = booleanSettingOf(line);
    if (setting !== null) defaults.set(setting.name, setting.value);
  }
  return defaults;
}

function booleanSettingOf(line: string): { name: string, value: boolean } | null {
  const tokens = line.trim().split(/\s+/);
  const value = tokens[tokens.length - 1];
  const isBooleanSetting = tokens.length >= 2 && /^[A-Za-z0-9_.-]+$/.test(tokens[0]) && (value === "true" || value === "false");
  return isBooleanSetting ? { name: tokens[0], value: value === "true" } : null;
}

/**
 * THE STOPPED DAEMON'S REPAIR: `codex app-server daemon start`, through `asked`, the same reader the check asked with, so it is the `codex` the check found and a test's `run` is the only program it reaches.
 * It never throws: a start that fails, or a `codex` that has gone, is its line.
 * @param asked the reader the check asked with
 */
function daemonStart(asked: ReturnType<typeof askerFor>): Repair {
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

/**
 * The reader of a program's output for `home`: `codex` is tried on the PATH and then in `<home>/.local/bin`, and a program that is not there is `absent`, not a failure.
 * The tick runs the check under a unit's PATH and a person runs `host:check` under theirs, so both places are tried.
 * @param home the host's home, where `.local/bin` is looked in
 * @param run returns a program's stdout and throws as `execFileSync` does
 */
function askerFor(home: string, run: (program: string, args: string[]) => string) {
  return (program: string, args: string[]): { text: string } | { absent: true } | { failure: string } => {
    for (const candidate of program === "codex" ? ["codex", join(home, ".local", "bin", "codex")] : [program]) {
      const asked = askOnce({ candidate, args, run });
      if (asked !== null) return asked;
    }
    return { absent: true };
  };
}

function askOnce({ candidate, args, run }: { candidate: string; args: string[]; run: (program: string, args: string[]) => string; }): { text: string } | { failure: string } | null {
  try {
    return { text: run(candidate, args) };
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    return { failure: causeOf(cause) };
  }
}

/**
 * The features the config declares, with what the read said when it did not succeed: a missing file declares nothing (`configNote` says so), and an unreadable one is a finding.
 * @param config the path of the Codex config file
 * @param readCodexConfig reads the text of the file at a path
 */
function readDeclaredFeatures(config: string, readCodexConfig: (path: string) => string): { declared: Set<string>, configNote: string, configFinding: Finding | null } {
  const read = declaredFeaturesOf(config, readCodexConfig);
  if ("declared" in read) return { declared: read.declared, configNote: "", configFinding: null };
  if ((read.cause as NodeJS.ErrnoException).code === "ENOENT") {
    return { declared: new Set<string>(), configNote: ` (\`${config}\` does not exist, so nothing is declared)`, configFinding: null };
  }
  return { declared: new Set<string>(), configNote: "", configFinding: unreadableConfigFinding(config, read.cause) };
}

function declaredFeaturesOf(config: string, readCodexConfig: (path: string) => string): { declared: Set<string> } | { cause: unknown } {
  try {
    return { declared: codexDeclaredFeatures(readCodexConfig(config)) };
  } catch (cause) {
    return { cause };
  }
}

function unreadableConfigFinding(config: string, cause: unknown): Finding {
  return { unit: config, problem: "CODEX CONFIG UNREADABLE", manualFix: true,
    detail: `\`${config}\` could not be read (${causeOf(cause)}), so which feature defaults it declares is UNKNOWN rather than all of them.` };
}

/**
 * THE FEATURES A CODEX CONFIG DECLARES, read from the `[features]` table: a `name = true|false` key, a dotted `a.b = ...` key, and a
 * `[features.a]` sub-table's `b = ...` (which is feature `a.b`). A line scan and not a TOML parser, as `codexTrustedProjects` is: a
 * spelling it does not find reads as undeclared, which is the safe way to be wrong. A key whose value is not a boolean is not a
 * declaration of a feature.
 * @param text the text of the Codex config file
 */
export function codexDeclaredFeatures(text: string): Set<string> {
  const declared = new Set<string>();
  let prefix: string | null = null;
  for (const line of text.split("\n")) {
    const header = /^\s*\[(.*)\]\s*(?:#.*)?$/.exec(line);
    if (header !== null) prefix = prefixOfTable(header[1].trim());
    else if (prefix !== null) addDeclaredKey(declared, prefix, line);
  }
  return declared;
}

function addDeclaredKey(declared: Set<string>, prefix: string, line: string): void {
  const key = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*=\s*(?:true|false)\s*(?:#.*)?$/.exec(line);
  if (key !== null) declared.add(`${prefix}${key[1] ?? key[2] ?? key[3]}`);
}

function prefixOfTable(table: string): string | null {
  if (table === "features") return "";
  if (table.startsWith("features.")) return `${table.slice("features.".length).replace(/["']/g, "")}.`;
  return null;
}

/**
 * The one finding that the client and the daemon disagree: their versions when they differ, and the feature defaults that differ and the config does not declare. Its remedy is
 * words only: it names the line to add, and the value the client already runs with.
 * @param given what the finding says
 * @param given.unit the finding's unit name
 * @param given.config the path of the Codex config file
 * @param given.configNote what the config note says about a missing file, or empty
 * @param given.skew whether the CLI's and the daemon's versions differ
 * @param given.cliVersion the CLI's version
 * @param given.appServerVersion the daemon's version
 * @param given.undeclared the differing feature defaults the config does not declare
 * @param given.configReadable whether the config could be read
 */
function disagreementFinding({ unit, config, configNote, skew, cliVersion, appServerVersion, undeclared, configReadable }: {
  unit: string; config: string; configNote: string; skew: boolean; cliVersion: string; appServerVersion: string;
  undeclared: { flag: string, client: boolean, daemon: boolean }[]; configReadable: boolean;
}): Finding {
  const parts = disagreementParts({ skew, cliVersion, appServerVersion, configNote, undeclared, configReadable });
  const lines = undeclared.map(({ flag, client: c }) => `\`${flag} = ${c}\``);
  return { unit, problem: CLIENT_DAEMON_DISAGREE, manualFix: true,
    detail: `${parts.join("; ")}. A session that meets a default the other build does not has stopped on a dialog before (#4437). `
      + `This check edits nothing: declaring a flag is a ruling. ${disagreementRemedy({ config, lines })} `
      + `${CODEX_UPDATE_OWNER} is the one owner of a version move (a daemon updating itself outside it is this drift), and it moves both.` };
}

function disagreementParts({ skew, cliVersion, appServerVersion, configNote, undeclared, configReadable }: { skew: boolean; cliVersion: string; appServerVersion: string; configNote: string; undeclared: { flag: string, client: boolean, daemon: boolean }[]; configReadable: boolean; }): string[] {
  const parts: string[] = [];
  if (skew) parts.push(`the CLI is ${cliVersion} and the daemon it talks to is ${appServerVersion}`);
  if (configReadable && undeclared.length > 0) {
    parts.push(`${undeclared.length} feature${undeclared.length === 1 ? "" : "s"} default${undeclared.length === 1 ? "s" : ""} differently and `
      + `${undeclared.length === 1 ? "is" : "are"} not declared in \`[features]\`${configNote}: `
      + undeclared.map(({ flag, client: c, daemon: d }) => `\`${flag}\` (CLI ${c}, daemon ${d})`).join(", "));
  }
  return parts;
}

function disagreementRemedy({ config, lines }: { config: string; lines: string[] }): string {
  return lines.length === 0 ? "Update the CLI to the daemon's release (or the daemon to the CLI's)."
    : `Once ruled, add ${lines.join(", ")} under \`[features]\` in \`${config}\`, the value the client already runs with.`;
}

/**
 * @param program the program to run
 * @param args its arguments
 */
function runProgram(program: string, args: string[]): string {
  return execFileSync(program, args, { encoding: "utf8", timeout: CODEX_READ_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
}
