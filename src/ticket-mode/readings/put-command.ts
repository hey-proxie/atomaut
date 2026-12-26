#!/usr/bin/env node
// @ts-check
/**
 * `atomaut reading:put --file=<path>`: hand the board a reading built on this host (A11-548).
 *
 * A project's reading that is not built in Actions (a11ign's calls-and-dollars figures are read from this host's transcripts) cannot be an artifact the board fetches, and a project cannot import this tool's code or know its state
 * directory (ADR 0045). So it hands the reading over here: the file is checked against the contract (`reading.ts`) and copied, whole and atomically, to `<stateDirectory>/readings/<name>.json`, where the board reads it at its next read
 * (within the hour) and tells the chairman once for its period. A newer file of the same name replaces the older. Exit 0 and `reading <name> <period> queued for the board`; exit 2, with the validator's reason on stderr and nothing
 * written, for a file that is not a reading or cannot be read; exit 1 when the host's settings cannot be read. The state directory is the host's (`$ATOMAUT_HOST`).
 */
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { readTicketSettings } from "../settings/settings.ts";
import { parseReadingText, READINGS_DIRECTORY } from "./reading.ts";
import type { PutFiles, PutResult, QueueRequest, ReadTextResult } from "./put-command.types.ts";

const USAGE = "usage: reading:put --file=<path to a reading.json>";

/** The files read and written for real: the new file is written beside the old one, then renamed over it. */
export const realPutFiles: PutFiles = {
  read: (path) => readFileSync(path, "utf8"),
  writeAtomically: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.next`, text);
    renameSync(`${path}.next`, path);
  },
};

/** Run the command on this process's arguments and host: print its line and exit with its code. */
export function main(): never {
  refuseUnknownFlags(["--file="], { entry: import.meta.url, command: "atomaut reading:put" });
  const { code, out } = putReading(flagValue(process.argv, "file"), readTicketSettings(process.env).stateDir);
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  return process.exit(code);
}

/**
 * Queue the reading in `file` for the board of the host whose state directory is `stateDir`, through `files`. The file is checked first and nothing is written for one that is not a reading. What is written is the reading as the
 * contract reads it (its own fields only), not the file's bytes. A missing `file` flag, and a file that cannot be read, are exit 2 as a file that is not a reading is.
 * @param file the path of the reading file, or undefined when no `--file` flag was given
 * @param stateDirectory the state directory of the host the reading is queued for
 * @param files how the file is read and written, the real files by default
 */
export function putReading(file: string | undefined, stateDirectory: string, files: PutFiles = realPutFiles): PutResult {
  if (file === undefined || file === "") return { code: 2, out: USAGE };
  const read = textOf(file, files);
  return read.ok ? queue({ file, text: read.text, stateDirectory }, files) : { code: 2, out: read.out };
}

/** The text of `file` through `files`, or the line that says it could not be read. */
function textOf(file: string, files: PutFiles): ReadTextResult {
  try {
    return { ok: true, text: files.read(file) };
  } catch (error) {
    return { ok: false, out: `reading:put: ${file} could not be read: ${Error.isError(error) ? error.message : String(error)}` };
  }
}

/** Check the `text` of `file` against the contract and write it through `files` as `<stateDirectory>/readings/<name>.json`, `stateDirectory` being the board's. */
function queue({ file, text, stateDirectory }: QueueRequest, files: PutFiles): PutResult {
  const parsed = parseReadingText(text);
  if (!parsed.ok) return { code: 2, out: `reading:put: ${file} is not a reading: ${parsed.reason}` };
  const { reading } = parsed;
  files.writeAtomically(join(stateDirectory, READINGS_DIRECTORY, `${reading.name}.json`), `${JSON.stringify(reading, null, 2)}\n`);
  return { code: 0, out: `reading ${reading.name} ${reading.period} queued for the board` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
