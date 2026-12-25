/**
 * `node src/monitoring/scan.ts [--since=-24h]` counts the lines of this host's journal that match a secret pattern, by unit and pattern. NEVER THE TEXT: the output names what would be
 * dropped and prints no byte of it.
 * @module
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { linesOf, secretPatterns, UNIT_FIELDS, unitOf } from "./journal.ts";
import type { SecretPattern } from "./journal.types.ts";

/** The count of one scan. */
export class SecretScan {
  private lines = 0;
  private matched = 0;
  private readonly found = new Map<string, number>();
  private readonly patterns: readonly [string, RegExp][];

  constructor(patterns: readonly [string, RegExp][]) {
    this.patterns = patterns;
  }

  /** Adds one `journalctl -o json` line, given as `json`. */
  add(json: string): void {
    const entry = JSON.parse(json) as Record<string, unknown>;
    const message = messageOf(entry.MESSAGE);
    this.lines += 1;
    const names = this.patterns.filter(([, regex]) => regex.test(message)).map(([name]) => name);
    if (names.length === 0) return;
    this.matched += 1;
    for (const name of names) this.count(`${unitOf(entry)}  ${name}`);
  }

  /** The counts, never the text. A line that matches two patterns is counted under both, and once in the total. */
  report(): string {
    const rows = [...this.found].toSorted((left, right) => right[1] - left[1]).map(([key, count]) => `  ${count}  ${key}`);
    return [`${this.matched} of ${this.lines} journal lines match a secret pattern and would be dropped.`, ...rows].join("\n");
  }

  private count(key: string): void {
    this.found.set(key, (this.found.get(key) ?? 0) + 1);
  }
}

/** journalctl writes a `message` that is not valid UTF-8 as an array of bytes. */
export function messageOf(message: unknown): string {
  if (Array.isArray(message)) return Buffer.from(message as number[]).toString("utf8");
  return typeof message === "string" ? message : "";
}

async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { since: { type: "string", default: "-24h" } } });
  const scan = await scanJournal(values.since);
  console.log(scan.report());
}

export async function scanJournal(since: string): Promise<SecretScan> {
  const scan = new SecretScan(compiledPatterns(secretPatterns()));
  const fields = ["MESSAGE", ...UNIT_FIELDS].join(",");
  const journal = spawn("journalctl", [`--since=${since}`, "--output=json", `--output-fields=${fields}`, "--all"], { stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise<number | null>((resolve, reject) => journal.once("error", reject).once("close", resolve));
  for await (const line of linesOf(journal.stdout)) scan.add(line);
  const code = await ended;
  if (code !== 0) throw new Error(`journalctl ended with ${code}: the journal was not scanned`);
  return scan;
}

export function compiledPatterns(patterns: readonly SecretPattern[]): [string, RegExp][] {
  return patterns.map((pattern) => [pattern.name, new RegExp(pattern.regex, pattern.ignoreCase ? "i" : "")]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main(process.argv.slice(2));
