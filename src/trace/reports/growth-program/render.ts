/**
 * The growth tables as text.
 */

import type { GrowthReading } from "../growth.types.ts";
import type { summarise } from "./summary.ts";

const PERCENT = 100;

const pct = (fraction: number) => `${(fraction * PERCENT).toFixed(1)}%`;

const thousands = (n: number) => n.toLocaleString("en-US");

const TOP_SESSIONS = 15;

const TOP_COMMANDS = 30;

const OTHER_COMMANDS = "(other commands)";

/**
 * `reading` is the command's own inputs, printed so the table can be re-asked; `byCommand` adds the Bash split.
 * @param summary what `summarise` returned
 * @param reading the command's own inputs, and whether to split Bash by command
 * @param reading.from the start of the window
 * @param reading.to the end of the window
 * @param reading.root the directory of transcripts
 * @param reading.sessions the pattern the session's name must match
 * @param reading.transcripts how many transcripts were read
 * @param reading.byCommand whether the Bash row is split by command
 */
export function renderGrowth(summary: ReturnType<typeof summarise>, reading: GrowthReading): string {
  const reasons = Object.entries(summary.notDerivable).map(([why, n]) => `${why} ${thousands(n)}`).join(", ") || "none";
  return [
    `# Worker context growth per request, by the tool before it`, "",
    `Window ${new Date(reading.from).toISOString()} to ${new Date(reading.to).toISOString()}; sessions matching \`${reading.sessions}\`; ${thousands(reading.transcripts)} transcripts under \`${reading.root}\`. Measured from each request's own usage.`, "",
    `${thousands(summary.requests)} main-thread requests; growth was derivable for ${thousands(summary.read)} (${pct(summary.coverage)}) and totals ${thousands(summary.tokens)} tokens. Not derivable: ${reasons}. Subagent (sidechain) requests, not counted: ${thousands(summary.sidechainRequests)}.`, "",
    "## By tool", "", ...tableOf(summary.byTool, "tool"), "",
    ...(reading.byCommand === true ? byCommandSection(summary) : []),
    `## By session (top ${TOP_SESSIONS} of ${summary.bySession.length})`, "", ...tableOf(summary.bySession.slice(0, TOP_SESSIONS), "session"), "",
  ].join("\n");
}

/**
 * `shareOf` is what the share column is a share of.
 * @param rows the rows to print
 * @param label the heading of the first column
 * @param shareOf what the share column is a share of
 */
function tableOf(rows: ReturnType<typeof summarise>["byTool"], label: string, shareOf: string = "share"): string[] {
  return [`| ${label} | requests | growth tokens | ${shareOf} | mean per request |`, "|---|---:|---:|---:|---:|",
    ...rows.map((row) => `| ${row.name} | ${thousands(row.requests)} | ${thousands(row.tokens)} | ${pct(row.share)} | ${thousands(Math.round(row.tokens / row.requests))} |`)];
}

/**
 * The Bash row of the table above, split by command: the first `TOP_COMMANDS`, the rest folded into one row so the printed rows still sum to the Bash line, and the sum check printed beside them.
 * @param summary what `summarise` returned
 */
function byCommandSection(summary: ReturnType<typeof summarise>): string[] {
  const { byCommand } = summary;
  const rows = [...byCommand.slice(0, TOP_COMMANDS), ...foldedRowsOf(byCommand.slice(TOP_COMMANDS))];
  return [
    "## Bash by command", "",
    "The `Bash` row above, split by the command's first word (`gh`, `git`, `pnpm` by their first subcommand, `node` by what it runs); a piped or chained line is its first command.", "",
    ...tableOf(rows, "command", "share of Bash"), "",
    sumCheckOf(rows, summary), "",
  ];
}

function foldedRowsOf(rest: ReturnType<typeof summarise>["byCommand"]) {
  return rest.length === 0 ? [] : [{
    name: `${OTHER_COMMANDS}: ${thousands(rest.length)}`, requests: rest.reduce((sum, row) => sum + row.requests, 0), tokens: rest.reduce((sum, row) => sum + row.tokens, 0),
    share: rest.reduce((sum, row) => sum + row.share, 0),
  }];
}

function sumCheckOf(rows: ReturnType<typeof summarise>["byCommand"], summary: ReturnType<typeof summarise>): string {
  const tokens = rows.reduce((sum, row) => sum + row.tokens, 0);
  const requests = rows.reduce((sum, row) => sum + row.requests, 0);
  const bashRow = summary.byTool.find((row) => row.name === "Bash");
  const isAgrees = tokens === summary.bashTokens && requests === summary.bashRequests && tokens === (bashRow?.tokens ?? 0) && requests === (bashRow?.requests ?? 0);
  return `Sum check: the rows above total ${thousands(requests)} requests and ${thousands(tokens)} tokens; the Bash row of the table by tool is ${thousands(bashRow?.requests ?? 0)} and ${thousands(bashRow?.tokens ?? 0)}: ${isAgrees ? "EQUAL" : "NOT EQUAL"}.`;
}
