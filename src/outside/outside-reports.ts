#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: run one of a project's weekly reports (CI health, token cost, weekly review, the outsider verdict) from outside the project, behind `outside.reports` in `.agent-org/decisions.json`
/**
 * No project path or name may be written in this file: the project declares its scripts in .agent-org/project.json.
 * The reports are the project's own scripts run from here, never a second implementation, because the two actors must print the same thing.
 * The project's scripts must stay idempotent per period, so the org's run and the host's run post once whichever fires first.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { decisionSwitchesPath, readSwitches } from "../decisions/decision-provider.ts";
import { HOME_PROJECT, PROJECT_DECLARATION_PATH } from "../project/project-config.ts";
import type { HomeProject } from "../project/project-config.types.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";
import type { Declared, DeclarationRefusal, OutsideReportsDependencies, OutsideReportsResult, ReportOutcome, ReportRule, SayLine } from "./outside-reports.types.ts";

/** The key in `.agent-org/decisions.json`. Absent is off, and the project's own jobs run either way, so setting the key to `false` reverts only this path. */
export const OUTSIDE_REPORTS_SWITCH = "outside.reports";

/** The closed set of reports and where each may run. A report that runs on the host is refused under GitHub Actions, and says why.
 */
export const REPORTS: Readonly<Record<string, ReportRule>> = {
  "ci-health": { where: "runner", why: "reads public run lists and posts with a repository token" },
  "outsider-verdict": { where: "runner", why: "reads the registry and a public run list and files with a repository token" },
  "token-cost": { where: "host", why: "reads the session transcripts on the host's disk, which a runner does not have, and would post a figure of zero calls" },
  "weekly-review": { where: "host", why: "files through row-file, whose board step needs a credential a runner's own token is not" },
};

const CHILD_TIMEOUT_MS = 30 * 60_000;
/** The exit code the project's scripts share for "could not ask or could not run". */
const CANNOT_RUN = 2;

/**
 * A script path the project may declare: relative, inside the project, never a flag. A declared path that climbs out of the checkout would run something that is not the project's.
 * @param script the value the project declared, which may be of any type
 */
export const isScriptPathUsable = (script: unknown): script is string =>
  typeof script === "string" && script !== "" && !isAbsolute(script) && !script.startsWith("-") && !normalize(script).split("/").includes("..");

/**
 * The first line a child printed, stderr before stdout. A refusal is printed on stderr, so the line states the verdict and the log keeps the rest.
 * @param text the child's output
 */
const firstLine = (text: string): string => text.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

function main(): void {
  const [name, ...extra] = process.argv.slice(2);
  if (name === undefined || name.startsWith("-")) {
    console.error(`usage: atomaut outside-reports <${Object.keys(REPORTS).join("|")}> [arguments the report's script takes, after the declared ones]`);
    process.exit(CANNOT_RUN);
  }
  const result = outsideReport(name, extra, liveDependencies((line) => console.log(line)));
  if (!result.ran) console.log(`outside-reports: nothing ran (${result.why}${result.why === "off" ? `: ${OUTSIDE_REPORTS_SWITCH} is not true in ${decisionSwitchesPath(HOME_PROJECT.settings)}` : (result.detail === undefined ? "" : `: ${result.detail}`)})`);
  process.exit(exitCodeOf(result));
}

/**
 * The live reads of the switches, the declaration and the script, from the project's own settings root and checkout.
 * The child's output is the report's own record, so it is passed on whole, and one line says how it ended.
 * @param say where each diagnostic line is written
 * @param project the project to read; a test may name another
 */
export function liveDependencies(say: SayLine = printDiagnostic, project: Readonly<HomeProject> = HOME_PROJECT): OutsideReportsDependencies {
  const root = project.checkout;
  return {
    switches: readSwitches(decisionSwitchesPath(project.settings), { diagnostic: say, state: processState, read: readFileSync }),
    onRunner: process.env.GITHUB_ACTIONS === "true",
    say,
    declaration: () => readDeclarationText(project.settings),
    scriptExists: (script) => existsSync(join(root, script)),
    run: (declared, extra) => runDeclaredScript(root, declared, extra),
  };
}

const readDeclarationText = (settings: string): string | null => {
  try {
    return readFileSync(join(settings, PROJECT_DECLARATION_PATH), "utf8");
  } catch {
    return null;
  }
};

const runDeclaredScript = (root: string, declared: Declared, extra: string[]): ReportOutcome => {
  const child = spawnSync(process.execPath, [join(root, declared.script), ...declared.args, ...extra], { cwd: root, encoding: "utf8", timeout: CHILD_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
  if (child.stdout) process.stdout.write(child.stdout);
  if (child.stderr) process.stderr.write(child.stderr);
  const said = firstLine(child.stderr) || firstLine(child.stdout);
  return { code: child.status, line: `exit ${child.status ?? "none (timed out or not started)"}${said === "" ? "" : ` -- ${said}`}` };
};

/**
 * The child's own exit code when it ran, since a script's 1 is a verdict and its 2 is "could not ask". Otherwise 0 when nothing ran for a reason that is not a fault, and 2 for one that is.
 * @param result what the report run returned
 */
export function exitCodeOf(result: OutsideReportsResult): number {
  if (result.ran) return result.code ?? CANNOT_RUN;
  return result.why === "off" || result.why === "undeclared" ? 0 : CANNOT_RUN;
}

/**
 * One run of one report. A failing report never throws: its exit is returned and said.
 * The caller's extra arguments follow the declared ones, so a host unit can name the week without the declaration knowing it.
 * @param name the report's name, one of the closed set
 * @param extra the arguments the caller adds after the declared ones
 * @param dependencies the reads and the child runner
 */
export function outsideReport(name: string, extra: string[], dependencies: OutsideReportsDependencies): OutsideReportsResult {
  const refused = refusalBeforeDeclaration(name, dependencies);
  if (refused !== undefined) return refused;
  const declared = declaredOrRefusal(name, dependencies);
  if ("ran" in declared) return declared;
  if (!dependencies.scriptExists(declared.script)) return { ran: false, why: "script-missing", detail: `${declared.script} is not in the project's checkout` };
  const outcome = dependencies.run(declared, extra);
  dependencies.say(`outside-reports: ${name}: ${outcome.line}`);
  return { ran: true, ...outcome };
}

const refusalBeforeDeclaration = (name: string, dependencies: OutsideReportsDependencies): OutsideReportsResult | undefined => {
  if (!isOutsideReportsOn(dependencies.switches)) return { ran: false, why: "off" };
  const report = REPORTS[name];
  if (report === undefined) return { ran: false, why: "unknown-report", detail: `${name} is not one of ${Object.keys(REPORTS).join(", ")}` };
  if (report.where === "host" && dependencies.onRunner) return { ran: false, why: "wrong-place", detail: `${name} runs on the host, not under GitHub Actions: it ${report.why}` };
  return undefined;
};

const declaredOrRefusal = (name: string, dependencies: OutsideReportsDependencies): Declared | OutsideReportsResult => {
  const text = dependencies.declaration();
  if (text === null) return { ran: false, why: "declaration-unusable", detail: "the project declaration could not be read" };
  const declared = declaredReport(text, name);
  if (declared === "undeclared") return { ran: false, why: "undeclared", detail: `the project declares no units.reports.${name}` };
  if ("refusal" in declared) return { ran: false, why: "declaration-unusable", detail: declared.refusal };
  return declared;
};

/**
 * Whether the flag is on. Anything but the boolean true is off, and the flag is read with the same reader as routing.haikuDefault.
 * @param switches the switches read from the decisions file
 */
export function isOutsideReportsOn(switches: Readonly<Record<string, boolean | undefined>>): boolean {
  return switches[OUTSIDE_REPORTS_SWITCH] === true;
}

/**
 * The project's declaration of one report, from its .agent-org/project.json. A missing or malformed declaration is a reason, never a default, because running a script the project did not name is the one thing this command must not do.
 * @param text the declaration file's text
 * @param name the report's name
 * @returns the declared script, "undeclared" when the project names no such report, or a reason the declaration cannot be used
 */
export function declaredReport(text: string, name: string): Declared | "undeclared" | DeclarationRefusal {
  const parsed: any = parseDeclarationJson(text);
  if (parsed === undefined) return { refusal: "the project declaration is not valid JSON" };
  const entry = parsed?.units?.reports?.[name];
  if (entry === undefined) return "undeclared";
  if (!isScriptPathUsable(entry?.script)) return { refusal: `units.reports.${name}.script must be a path inside the project, not a flag, an absolute path or one that climbs out` };
  const arguments_ = entry.args ?? [];
  if (!Array.isArray(arguments_) || arguments_.some((argument) => typeof argument !== "string")) return { refusal: `units.reports.${name}.args must be a list of strings` };
  return { script: entry.script, args: arguments_ };
}

/**
 * The text parsed as JSON, or undefined when it is not JSON, since JSON.parse never returns undefined.
 * @param text the declaration file's text
 */
const parseDeclarationJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
