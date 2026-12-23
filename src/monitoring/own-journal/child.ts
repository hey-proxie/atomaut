/**
 * `node child.ts <host> <sinceMs> [unit]` streams this host's journal and prints one `ErrorsRead` as JSON (HEY-321). A process of its own, because a day of lines takes seconds to match and the board has one
 * thread. It prints the finished tally only, and its error message never quotes a journal line.
 * @module
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import type { ErrorsRead } from "../../ticket-mode/failure-alerts/errors.ts";
import { JOURNAL_FIELDS, JournalTally } from "./tally.ts";

/** journalctl's words, on stderr, where it ends well although it read less than the whole journal. */
const NOT_ALL_READ = "not seeing messages";
const NO_JOURNAL = "No journal files were";

async function main([host = "", sinceMs, unit]: string[]): Promise<void> {
  try {
    process.stdout.write(JSON.stringify(await readJournal(host, Number(sinceMs), unit)));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
}

async function readJournal(host: string, sinceMs: number, unit: string | undefined): Promise<ErrorsRead> {
  const tally = new JournalTally({ sinceMs, unit }, host);
  const args = [`--since=@${Math.floor(sinceMs / 1000)}`, "--output=json", "--all", "--no-pager", `--output-fields=${JOURNAL_FIELDS.join(",")}`];
  const journal = spawn("journalctl", args, { stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  journal.stderr.setEncoding("utf8").on("data", (chunk: string) => { said += chunk; });
  const ended = new Promise<number | null>((resolve, reject) => journal.once("error", reject).once("close", resolve));
  for await (const line of createInterface({ input: journal.stdout })) tally.add(line);
  const code = await ended;
  if (code !== 0 || said.includes(NO_JOURNAL)) throw new Error(`journalctl ended with ${code}: ${said.trim().split("\n")[0]}`);
  return { ...tally.read(), ...(said.includes(NOT_ALL_READ) ? { partial: true } : {}) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main(process.argv.slice(2));
