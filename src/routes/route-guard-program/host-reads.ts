/** What the reading asks of this host: whether a provider is declared, the decision log, the closed rows and the trace store. */
import { readFileSync } from "node:fs";

import type { ErrorWithCode } from "../index.types.ts";
import type { HostFacts, RouteStart, RowResult } from "../route-guard.types.ts";
import { cannot } from "./cannot-read.ts";

export async function hostFacts(): Promise<HostFacts> {
  const logPath = hostLogPath;
  try {
    const { homeHostConfig } = await import("../../host/host-config.ts");
    return { providerDeclared: homeHostConfig().triage?.provider === "jev", logPath };
  } catch (error) {
    return cannot(`the host declaration could not be read (${(error as Error)?.name ?? "unknown error"}), so whether a provider is declared is not known and nothing was posted.`);
  }
}

/** The decision log's path on this host. */
async function hostLogPath(): Promise<string> {
  const { stateEntryPath } = await import("../../host/host-config.ts");
  const { decisionLogPathFrom } = await import("../../decision-provider/decision-log-writing.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

/** The rows' results from `gh` (the rows closed since the earliest routing) and the trace store (their pull requests' reviews and merges). A row `gh` did not return has not closed. `rows` are the routed starts and `storePath` the trace store's file, when one was given. */
export async function readResults(rows: readonly RouteStart[], storePath: string | undefined): Promise<Map<number, RowResult>> {
  const [{ readStore }, { defaultStore }, { readClosedRows }, { pullOutcome }] = await Promise.all([import("../../trace/store.ts"), import("../../trace/otel-receiver-program.ts"), import("../../trace/reports/haiku-tier-report-program/closed-rows.ts"), import("../../trace/reports/haiku-tier-report-program/row-measures.ts")]);
  const wanted = new Set(rows.filter((start) => start.tracker === undefined).map((start) => start.row));
  if (wanted.size === 0) return new Map();
  const closed = readClosedRows(Math.min(...rows.filter((start) => start.tracker === undefined).map((start) => start.at)), Date.now()).filter((row) => wanted.has(row.number));
  const pulls = readStore(storePath ?? defaultStore()).filter((event) => event.source === "github" && (event.kind === "merged" || event.kind === "reviewed"));
  return new Map(closed.map((row) => [row.number, row.unresolved === true ? { merged: false, rejections: 0, unresolved: true } : pullOutcome(pulls, row.pr)] as const));
}

/** An absent log is the provider never having been asked; any other failure to read it is not that. `path` is the decision log. */
export function readLog(path: string): unknown[] {
  try {
    return readFileSync(path, "utf8").split("\n").filter((line) => line !== "").map(parseLine);
  } catch (error) {
    if ((error as ErrorWithCode)?.code === "ENOENT") return [];
    return cannot(`the decision log could not be read (${(error as ErrorWithCode)?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}
