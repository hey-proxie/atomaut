#!/usr/bin/env node
// @ts-check
/**
 * `atomaut ticket:page-reports [--json]`: print what the pages left open on the board showed through the last update (HEY-22).
 *
 * A run cannot hold a page open and may not pair a browser, so a check that "the next update shows Updating, then Back, on a page left open" is answered from what each page reported to the board's service
 * (`page-reports.ts`, kept in `page-reports-file.ts`). It reads that one file and the version of this tool folder: it calls no route, opens no socket, writes nothing and reads neither the board's key nor its browser
 * sessions. The last update is the one to the version this host runs (else, when the version cannot be read, the newest the file holds). Exit 0 when a page reported it; exit 1 when none did (the answer is still printed) or
 * when the file cannot be read; exit 2 for wrong arguments.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { TOOL_ROOT } from "../install/paths.ts";
import { toolVersionAt } from "../install/tool-copy/tool-versions.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { AnswerRenderer, PageReportsAnswer, PageReportsResult } from "./page-reports-command.types.ts";
import { pageReportsPath, readPageReports } from "./page-reports/page-reports-file.ts";
import { hostSettingsOf } from "./worktree-command.ts";
import type { PageReport, ReportedUpdate } from "./page-reports/page-reports.types.ts";

const USAGE = "usage: atomaut ticket:page-reports [--json]";

/**
 * The command as `atomaut ticket:page-reports` runs it, on the words `argv`: an unknown flag is refused, then its result is printed.
 * @param argv the command's arguments
 */
export function runCommand(argv: string[]): void {
  refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "atomaut ticket:page-reports" });
  print(main(argv));
}

/**
 * Run the command on its arguments `argv`, for the board `environment` names and the tool folder `root`.
 * @param argv the command's arguments
 * @param environment the variables the board's state folder is read from
 * @param root the tool folder whose version is read
 */
export function main(argv: readonly string[], environment: NodeJS.ProcessEnv = process.env, root: string = TOOL_ROOT): PageReportsResult {
  return argv.some((argument) => argument !== "--json") ? { code: 2, out: USAGE, refused: true } : answered(argv.includes("--json") ? JSON.stringify : asText, environment, root);
}

/**
 * The answer of the board `environment` names for the tool folder `root`, printed with `render`. A file that cannot be read is said to be that (exit 1, on stderr), and is never read as no page having reported.
 * @param render prints the answer
 * @param environment the variables the board's state folder is read from
 * @param root the tool folder whose version is read
 */
function answered(render: AnswerRenderer, environment: NodeJS.ProcessEnv, root: string): PageReportsResult {
  try {
    const answer = answerFrom(environment, root);
    return { code: answer.last === null ? 1 : 0, out: render(answer) };
  } catch (error) {
    return { code: 1, out: `ticket:page-reports: ${(error as Error).message}`, refused: true };
  }
}

/** The answer the board `environment` names gives for the tool folder `root`, read from its page reports file. */
function answerFrom(environment: NodeJS.ProcessEnv, root: string): PageReportsAnswer {
  const stateDirectory = hostSettingsOf(environment).stateDir;
  return answerOf(readPageReports(pageReportsPath(stateDirectory)).updates, toolVersionAt(root));
}

/** The answer for the `updates` the file holds when this host runs `running`: the newest update to that version, or the newest update when the version is unknown. PURE. */
export function answerOf(updates: readonly ReportedUpdate[], running: string | null): PageReportsAnswer {
  return { running, last: (running === null ? updates.at(-1) : updates.findLast((update) => update.to === running)) ?? null, updates };
}

/** The lines a run reads for `answer`: a line for each page of the last update, or that none reported it, then a line for each other update the file holds, the newest first. PURE. */
function asText(answer: PageReportsAnswer): string {
  // eslint-disable-next-line unicorn/prefer-default-parameters -- running is null, not undefined, when the version cannot be read, which a default would not take
  const { running, last, updates } = answer;
  const head = last === null ? [`no page reported the update to ${running ?? "a newer version"}`] : last.pages.map(pageLine);
  const earlier = updates.filter((update) => update !== last).toReversed().map(earlierLine);
  return [...head, ...(earlier.length === 0 ? [] : ["earlier updates:", ...earlier])].join("\n");
}

/** The line for `page`: its name and connection, then the screens it showed with their times, then the versions. PURE. */
function pageLine(page: PageReport): string {
  const shown = [["Updating", page.updatingAt], ["Slow", page.slowAt], ["Back", page.backAt]] as const;
  const times = shown.flatMap(([view, at]) => (at === null ? [] : `${view} ${isoOf(at)}`));
  const moved = page.from === null ? `to ${page.to}` : `${page.from} -> ${page.to}`;
  return `${page.page} (connection ${page.connection}): ${page.updatingAt === null ? "Back only (Updating not shown), " : ""}${times.join(", ")}, ${moved}`;
}

/** The line for `update`, which is not the last: its versions, how many pages reported it, and when the newest of them showed Back. PURE. */
function earlierLine(update: ReportedUpdate): string {
  const newest = Math.max(...update.pages.map((page) => page.backAt));
  const count = update.pages.length;
  return `${update.from ?? "?"} -> ${update.to}: ${count} ${count === 1 ? "page" : "pages"}, last Back ${isoOf(newest)}`;
}

/** The time `at`, in milliseconds since the epoch, as ISO 8601 UTC to the second. PURE. */
const isoOf = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Print the command's `result`, and set its exit code. */
function print(result: PageReportsResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) runCommand(process.argv.slice(2));
