/** Do not import `engineer-route.ts` at the top of this file: it resolves the host's checkout when imported, so this reading and its test would refuse on a machine with no `ATOMAUT_HOST`, for a question that is only about the lines it is handed. */
import { readFileSync } from "node:fs";

import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { ErrorWithCode } from "./index.types.ts";
import type { Criteria, DecisionsAndRepos, MergedDiff } from "./route-accuracy.types.ts";
import { formatRouteAccuracy } from "./route-accuracy-program/accuracy-table.ts";
import { criteriaOf } from "./route-accuracy-program/criteria-view.ts";
import { routingDecisionsIn } from "./route-accuracy-program/decision-log.ts";
import { mergesOf } from "./route-accuracy-program/merged-diffs.ts";
import { routeAccuracy } from "./route-accuracy-program/scoring.ts";

const EXIT = { REPORTED: 0, CANNOT_READ: 2 };

export async function main(): Promise<void> {
  refuseUnknownFlags(["--log=", "--repos=", "--ref="], { entry: new URL("route-accuracy.ts", import.meta.url).href, command: "node src/routes/route-accuracy.ts" });
  const logPath = flagValue(process.argv, "log") ?? await decisionLogPathOrExit();
  const repos = (flagValue(process.argv, "repos") ?? "").split(",").filter((repository) => repository !== "");
  const { decisions, unreadable } = routingDecisionsIn(readLog(logPath));
  requireReposFor({ decisions, repos });
  if (decisions.length === 0) reportNoDecisions(unreadable);
  const criteria = await criteriaFromEngineerRoute();
  const merges = mergesOrExit({ decisions, repos });
  process.stdout.write(`${formatRouteAccuracy(routeAccuracy(decisions, merges, { criteria, unreadable }))}\n`);
  process.exit(EXIT.REPORTED);
}

async function decisionLogPathOrExit(): Promise<string> {
  try {
    return await decisionLogPathOfHost();
  } catch (error) {
    return cannotRead(`the decision log's place could not be worked out (${(error as Error)?.name ?? "unknown error"}); pass --log=<path>.`);
  }
}

async function decisionLogPathOfHost(): Promise<string> {
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { decisionLogPathFrom } = await import("../decision-provider/decision-log-writing.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

function requireReposFor({ decisions, repos }: DecisionsAndRepos): void {
  if (decisions.length > 0 && repos.length === 0) cannotRead("--repos=<path>,<path> names the checkouts whose merged pull requests the rows are joined to; without it every row would read as unmerged.");
}

function reportNoDecisions(unreadable: number): void {
  const nothing: Criteria = { scoreExamples: [], exampleRows: new Set() };
  const empty = routeAccuracy([], new Map(), { criteria: nothing, unreadable });
  process.stdout.write(`${formatRouteAccuracy(empty)}\n`);
  process.exit(EXIT.REPORTED);
}

async function criteriaFromEngineerRoute(): Promise<Criteria> {
  const route = await import("../engineer-route/route-criteria.ts");
  return criteriaOf({ score: route.SCORE_LEVEL_DATA, others: [route.MECHANICAL_DATA.yes, route.MECHANICAL_DATA.no, route.SUBSYSTEMS_DATA.yes, route.SUBSYSTEMS_DATA.no, route.DEBUGGING_DATA.yes, route.DEBUGGING_DATA.no] });
}

function mergesOrExit({ decisions, repos }: DecisionsAndRepos): Map<number, MergedDiff> {
  try {
    return mergesOf(new Set(decisions.map(({ row }) => row)), repos, { ref: flagValue(process.argv, "ref") });
  } catch (error) {
    return cannotRead(`git could not read a repository's merges (${(error as Error)?.message?.split("\n", 1)[0] ?? "unknown error"}).`);
  }
}

function cannotRead(message: string): never {
  process.stderr.write(`CANNOT READ: ${message}\n`);
  process.exit(EXIT.CANNOT_READ);
}

/**
 * An absent log is the provider never having been asked, so the reading is empty; any other failure to read it is not that.
 * @param path the decision log's file
 */
function readLog(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch (error) {
    if ((error as ErrorWithCode)?.code === "ENOENT") return [];
    return cannotRead(`the decision log could not be read (${(error as ErrorWithCode)?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}
