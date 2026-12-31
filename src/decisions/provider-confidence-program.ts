/**
 * The host is imported when the CLI needs it, not at the top, because the modules that know the host resolve its checkout on import: a top-level import would make the reading refuse on a machine with no `ATOMAUT_HOST`.
 */
import { readFileSync } from "node:fs";

import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { ErrorWithCode } from "./provider-confidence.types.ts";
import { confidenceReading } from "./provider-confidence-program/confidence-reading.ts";
import { formatConfidenceReading } from "./provider-confidence-program/reading-table.ts";
import { DEFAULT_WINDOW_MS, parseWindow } from "./provider-confidence-program/window.ts";

/** The code of a run that could not ask the decision log. */
const CANNOT_ASK = 2;

export async function main(): Promise<void> {
  refuseUnknownFlags(["--since", "--since=", "--log="], { entry: new URL("provider-confidence.ts", import.meta.url).href, command: "node src/decisions/provider-confidence.ts" });
  const windowMs = windowMsFromArgv(process.argv);
  const logPath = flagValue(process.argv, "log") ?? await hostLogPath();
  const reading = confidenceReading(readLog(logPath), { now: Date.now(), windowMs, declaredFloor: await declaredFloorOrNone() });
  process.stdout.write(`${formatConfidenceReading(reading)}\n`);
}

function windowMsFromArgv(argv: readonly string[]): number {
  const since = sinceFrom(argv);
  const windowMs = since === undefined ? DEFAULT_WINDOW_MS : parseWindow(since);
  if (windowMs === undefined) cannotAsk(`--since takes a number and m, h or d (30m, 24h, 7d), not ${JSON.stringify(since)}.`);
  return windowMs;
}

function cannotAsk(message: string): never {
  throw new CommandStopError(`CANNOT ASK: ${message}`, CANNOT_ASK);
}

/** The decision log beside this host's wake ledger. Not working that out is not an empty log: it is asked for `--log`. */
async function hostLogPath(): Promise<string> {
  try {
    return await decisionLogPathOfHost();
  } catch (error) {
    return cannotAsk(`the decision log's place could not be worked out (${(error as Error)?.name ?? "unknown error"}); pass --log=<path>.`);
  }
}

async function decisionLogPathOfHost(): Promise<string> {
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { decisionLogPathFrom } = await import("../decision-provider/decision-log-writing.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

/**
 * An absent log is the provider never having been asked, so the reading is empty; any other failure to read it is not that, and is not reported as that.
 * @param path the decision log's file
 */
function readLog(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch (error) {
    if ((error as ErrorWithCode)?.code === "ENOENT") return [];
    return cannotAsk(`the decision log could not be read (${(error as ErrorWithCode)?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}

/** The host's declared floor when it declares a provider; a host whose declaration cannot be read says so and shows no floor it did not see on a line. */
async function declaredFloorOrNone(): Promise<number | undefined> {
  try {
    const triage = await hostTriage();
    return triage?.provider === "jev" ? triage.minConfidence : undefined;
  } catch {
    process.stderr.write("atomaut: provider-confidence: the host declaration could not be read, so a floor is shown only where a log line named one\n");
    return undefined;
  }
}

async function hostTriage() {
  const { homeHostConfig } = await import("../host/host-config.ts");
  return homeHostConfig().triage;
}

/**
 * `--since 24h` and `--since=24h` are the same request: the row spells the first, the repository's other commands the second.
 * @param argv the command line's arguments
 */
function sinceFrom(argv: readonly string[]): string | undefined {
  const at = argv.indexOf("--since");
  return at === -1 ? flagValue(argv, "since") : argv[at + 1];
}
