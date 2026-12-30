import { readFileSync,statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { transcriptFiles } from "../../accounts/token-audit.ts";
import { flagValue,refuseUnknownFlags } from "../../lib/cli-flags.ts";
import type { GrowthRead, Query, Request,WindowRead } from "./growth.types.ts";
import { sessionOfTranscript } from "./growth-program/messages.ts";
import { renderGrowth } from "./growth-program/render.ts";
import { requestsOf } from "./growth-program/requests.ts";
import { summarise } from "./growth-program/summary.ts";

/**
 * Growth is read from the transcripts, not the store: a turn stored before `toolCall` names no tool. A request writes the result of the tool before it to the cache, and only the next request reads it, so growth belongs to the request one earlier.
 */
export const DEFINITIONS = [
  "GROWTH (measured): a request's `cacheRead` less the previous request's, in the same thread. It is the tokens the previous request wrote to the cache, which a later request then pays to read.",
  "ATTRIBUTION: the tool called by the request BEFORE the one that wrote the tokens (two requests before the one measured), because a write is read one request late. `mixed` when that request called more than one distinct tool, `(prompt)` when an order or prompt came between, `(start of window)` when the writer was the first request of its window (the system prompt and, after a compaction, the summary).",
  "NOT DERIVABLE (never 0): the first request of a thread; the first after a compaction or a clear; a request whose `cacheRead` fell; a request whose predecessor's fell (the window was rewritten to the cache).",
  "THREAD: the main thread and a subagent's sidechain are separate sequences. Only the main thread is counted into a session's growth.",
  "POPULATION: the main-thread requests of transcripts whose session is named by their first order, in a window of the request's own time.",
];

export function main() {
  refuseUnknownFlags(["--from", "--to", "--root", "--sessions", "--by-command"], { entry: new URL("growth.ts", import.meta.url).href, command: "node src/trace/reports/growth.ts" });
  const query = parseArguments(process.argv.slice(2));
  const { requests, transcripts } = readGrowth(query);
  const byCommand = process.argv.includes("--by-command") ? { byCommand: true as const } : {};
  process.stdout.write(`${renderGrowth(summarise(requests), { ...query, transcripts, ...byCommand })}\n`);
}

/**
 * Every request in the window of every transcript whose seat matches. A transcript last written before `from` cannot hold one, and is not read.
 * @param input the window to read, and which transcripts to read
 * @param input.from the window's start
 * @param input.to the window's end, which is not read
 * @param input.root the directory of transcripts
 * @param input.sessions a pattern the session's name must match
 */
export function readGrowth({ from, to, root, sessions }: Query): GrowthRead {
  const wanted = new RegExp(sessions);
  const read = [...transcriptFiles(root)].map((file) => requestsInWindow(file, { from, to, wanted })).filter((requests) => requests !== null);
  return { requests: read.flat(), transcripts: read.length };
}

/** The requests of `file` from `from` to before `to`, or `null` when it is no transcript of a session `wanted` matches that was written since `from`. */
function requestsInWindow(file: string, { from, to, wanted }: WindowRead): Request[] | null {
  if (statSync(file).mtimeMs < from) return null;
  const text = readFileSync(file, "utf8");
  const session = sessionOfTranscript(text);
  if (session === null || !wanted.test(session)) return null;
  return requestsOf(text, session).filter((request) => request.at >= from && request.at < to);
}

export function parseArguments(argv: string[]): Query {
  const usage = "usage: growth --from=<ISO> --to=<ISO> [--root=<dir of transcripts>] [--sessions=<regex, default ^worker-[0-9]+$>] [--by-command]";
  const from = Date.parse(flagValue(argv, "from") ?? "");
  const to = Date.parse(flagValue(argv, "to") ?? "");
  if (Number.isNaN(from) || Number.isNaN(to) || from >= to) throw new Error(`${usage}\n--from and --to must be ISO times with from < to`);
  return { from, to, root: flagValue(argv, "root") ?? join(homedir(), ".claude", "projects"), sessions: flagValue(argv, "sessions") ?? "^worker-[0-9]+$" };
}
