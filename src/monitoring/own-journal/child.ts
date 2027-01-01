#!/usr/bin/env node
/**
 * `node child.ts <host> <ask as JSON>` streams this host's journal and prints one `ErrorsRead` as JSON (HEY-321). A process of its own, because a day of lines takes seconds to match and the board has one
 * thread. It prints the finished tally only, and its error message never quotes a journal line.
 * @module
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import type { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

import type { ErrorsAsk, ErrorsRead } from "../../ticket-mode/failure-alerts/errors.types.ts";
import { linesOf } from "../journal.ts";
import { JOURNAL_FIELDS, JournalTally } from "./tally.ts";

/** journalctl's words, on stderr, where it ends well although it read less than the whole journal. */
const NOT_ALL_READ = "not seeing messages";
const NO_JOURNAL = "No journal files were";

async function main([host = "", ask = "{}"]: string[]): Promise<void> {
  try {
    const answer = await readJournal(host, JSON.parse(ask) as ErrorsAsk);
    process.stdout.write(JSON.stringify(answer));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
}

async function readJournal(host: string, ask: ErrorsAsk): Promise<ErrorsRead> {
  const tally = new JournalTally(ask, host);
  const arguments_ = [`--since=@${Math.floor(ask.sinceMs / 1000)}`, "--output=json", "--all", "--no-pager", `--output-fields=${JOURNAL_FIELDS.join(",")}`];
  const journal = spawn("journalctl", arguments_, { stdio: ["ignore", "pipe", "pipe"] });
  endWith(journal);
  let said = "";
  journal.stderr.setEncoding("utf8").on("data", (chunk: string) => { said += chunk; });
  const ended = new Promise<number | null>((resolve, reject) => journal.once("error", reject).once("close", resolve));
  const [code] = await Promise.all([ended, addLines(tally, journal.stdout)]);
  if (code !== 0 || said.includes(NO_JOURNAL)) throw new Error(`journalctl ended with ${code}: ${said.trim().split("\n", 1)[0]}`);
  return { ...tally.read(), ...(said.includes(NOT_ALL_READ) && { partial: true }) };
}

/** Ends `journal` with this process when the board cuts a read that ran too long: it sends SIGTERM to this process alone, which then ends by that signal, which is how the board knows the read was cut. */
function endWith(journal: ChildProcess): void {
  process.once("SIGTERM", () => {
    journal.kill("SIGKILL");
    process.kill(process.pid, "SIGTERM");
  });
}

async function addLines(tally: JournalTally, stream: Readable): Promise<void> {
  for await (const line of linesOf(stream)) tally.add(line);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main(process.argv.slice(2));
