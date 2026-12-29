/** What the command reads of this host: the decision log, the uses switched on, and the home tracker. Host modules are imported when needed, since they resolve the host's checkout on import. */
import { readFileSync } from "node:fs";

import { flagValue } from "../../lib/cli-flags.ts";
import { rows } from "../../plugins/rows.ts";
import type { ConfidenceReading, ErrorWithCode } from "../provider-confidence.types.ts";
import { confidenceReading } from "../provider-confidence-program/confidence-reading.ts";
import { DEFAULT_WINDOW_MS, parseWindow } from "../provider-confidence-program/window.ts";
import type { Gh, LiveTracker } from "../provider-low-confidence.types.ts";
import { cannotAsk } from "./command-exits.ts";

export const NO_PROVIDER = "No decision provider is declared, or no use is switched on: nothing is asked and nothing is filed.";

const runOnCodeHost: Gh = (arguments_) => rows().runnerWith({ echo: false })(arguments_);

const flagText = (argv: readonly string[], name: string): string | undefined => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? flagValue(argv, name) : argv[at + 1];
};

/**
 * The code host's program and the home tracker's repository, resolved only when a question may be filed: a host with no provider never needs either. What the program prints on stderr stays in a failure's message.
 *
 * @param argv the command's arguments
 */
export async function liveTracker(argv: readonly string[]): Promise<LiveTracker> {
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  return { run: runOnCodeHost, repo: flagValue(argv, "repo") ?? homeProjectDeclaration().repo };
}

export async function liveReading(argv: readonly string[]): Promise<ConfidenceReading> {
  const since = flagText(argv, "since");
  const windowMs = since === undefined ? DEFAULT_WINDOW_MS : parseWindow(since);
  if (windowMs === undefined) cannotAsk(`--since takes a number and m, h or d (30m, 24h, 7d), not ${JSON.stringify(since)}.`);
  return confidenceReading(readLog(await logPathOf(argv)), { now: Date.now(), windowMs });
}

async function logPathOf(argv: readonly string[]): Promise<string> {
  const logPath = flagValue(argv, "log");
  if (logPath !== undefined) return logPath;
  const { stateEntryPath } = await import("../../host/host-config.ts");
  const { decisionLogPathFrom } = await import("../../decision-provider/decision-log-writing.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

/**
 * An absent log is the provider never having been asked; any other failure to read it is not that.
 *
 * @param path the decision log's path
 */
function readLog(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch (error) {
    if ((error as ErrorWithCode)?.code === "ENOENT") return [];
    return cannotAsk(`the decision log could not be read (${(error as ErrorWithCode)?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}

/**
 * The uses the host's provider may answer: none when no `jev` provider is declared (or the declaration cannot be read), else those switched on in the project's switches file. Only the declared provider's name is read here, the same way `provider-confidence.ts` reads it.
 *
 * A declaration that cannot be read is a host with no provider to improve: this use is optional, and the tick's other reads say what is wrong with the host.
 */
export async function liveUses(): Promise<Set<string>> {
  try {
    return await switchedUses();
  } catch {
    return new Set();
  }
}

async function switchedUses(): Promise<Set<string>> {
  const { homeHostConfig } = await import("../../host/host-config.ts");
  if (homeHostConfig().triage?.provider !== "jev") return new Set();
  const { decisionSwitchesPath, readSwitches } = await import("../../decision-provider/project-files.ts");
  const { processState } = await import("../../routes/triage-provider.ts");
  const { HOME_SETTINGS } = await import("../../project/project-config.ts");
  const switches = readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: () => {}, state: processState, read: readFileSync });
  return new Set(Object.entries(switches).filter(([, on]) => on === true).map(([use]) => use));
}
