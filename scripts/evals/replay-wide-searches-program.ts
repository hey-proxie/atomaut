/**
 * Replays the recorded sessions of this host through the wide-search rule (HEY-482): how many calls it would refuse, so that a narrow search among them can be seen before the rule is trusted.
 * `node scripts/evals/replay-wide-searches.ts --days 2`. It prints each refusal's run, program and folder, never a command, which may hold private text.
 *
 * @module
 */
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { readTicketSettings } from "../../src/ticket-mode/settings/host-file-reading.ts";
import { searchRootsOf } from "../../src/ticket-mode/wide-search/search-roots.ts";
import { judgeSearch, SEARCH_TOOLS } from "../../src/ticket-mode/wide-search/wide-search.ts";
import type { SearchHost } from "../../src/ticket-mode/wide-search/wide-search.types.ts";
import type { RecordedCall, Replayed, SessionLine, ToolUseBlock } from "./replay-wide-searches.types.ts";

const DAY = 24 * 60 * 60_000;

/** Print what the rule makes of the sessions of the last `--days` (2) under `--sessions` (`~/.claude/projects`), from the words `arguments_`. */
export async function replayFromArguments(arguments_: readonly string[]): Promise<void> {
  const { values } = parseArgs({ args: [...arguments_], options: { days: { type: "string", default: "2" }, sessions: { type: "string", default: join(homedir(), ".claude", "projects") } } });
  const host = { roots: searchRootsOf(readTicketSettings()) };
  process.stdout.write(await replayed(values.sessions, Date.now() - Number(values.days) * DAY, host));
}

/** The report on the sessions under `folder` since `since`, judged against `host`. */
export async function replayed(folder: string, since: number, host: SearchHost): Promise<string> {
  return reportOf(await recordedCalls(folder, since), host);
}

/** Every searching call recorded under `folder` since `since`, one file read at a time; a call a resumed session copied is taken once. */
async function recordedCalls(folder: string, since: number): Promise<Replayed> {
  const calls = new Map<string, RecordedCall>();
  for (const file of sessionFiles(folder, since)) {
    const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
    for await (const text of lines) keep(calls, callsIn(parsedLine(text), basename(file, ".jsonl"), since));
  }
  return calls.values().toArray();
}

/** The session files under `folder`, subagents' included, written since `since`. */
function sessionFiles(folder: string, since: number): string[] {
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".jsonl"));
  return names.map((name) => join(folder, name)).filter((file) => statSync(file).mtimeMs >= since);
}

/** Add to `calls` each of `found` it does not hold yet, by id. */
function keep(calls: Map<string, RecordedCall>, found: readonly RecordedCall[]): void {
  for (const call of found) calls.set(call.id, calls.get(call.id) ?? call);
}

/** The session line `text` holds, or an empty one when it is not one. */
function parsedLine(text: string): SessionLine {
  try {
    return JSON.parse(text) as SessionLine;
  } catch {
    return {};
  }
}

/** The searching tools' calls a `line` of the session `run` records since `since`. */
function callsIn(line: SessionLine, run: string, since: number): RecordedCall[] {
  const content = line.message?.content;
  if (!Array.isArray(content) || Date.parse(line.timestamp ?? "") < since) return [];
  const searching = (content as ToolUseBlock[]).filter(({ type, id, name = "" }) => type === "tool_use" && id !== undefined && SEARCH_TOOLS.has(name));
  const place = { run: `${run} in ${line.cwd ?? "?"}`, cwd: line.cwd };
  return searching.map(({ id = "", name = "", input = {} }) => ({ ...place, id, tool: name, input }));
}

/** The report on `calls` judged against `host`: each refusal, then the counts. */
function reportOf(calls: Replayed, host: SearchHost): string {
  const judged = calls.map((call) => ({ call, ...judgeSearch(call, host) }));
  const refused = judged.filter(({ found }) => found !== undefined).map(({ call, found }) => `${call.run}: ${found?.program} ${found?.folder}`);
  const commands = calls.filter(({ tool }) => tool === "Bash").length;
  const unread = judged.reduce((total, each) => total + each.unread, 0);
  return [...refused, `read ${commands} Bash commands and ${calls.length - commands} Grep and Glob calls; the rule refuses ${refused.length}; ${unread} search roots could not be read from the text`, ""].join("\n");
}
