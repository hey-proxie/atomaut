import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckNote, LineLog, PluginRows, RowChanges, Said } from "./plugin-row-changes.types.ts";

/** The file, in the board's state folder, that keeps the failing rows the board has said. */
export const SAID_FILE = "plugin-rows-said.json";

/**
 * Says on `log` each change of `rows` since the board last said them, and records what it said, written whole (a temporary file renamed over the record).
 * The page's checks run in a child process with a silent log, so a plugin's own deps.log cannot say the change. The record is kept so a restarted board says nothing it has said.
 * @param stateDirectory the board's state folder, where the record is kept
 * @param rows the checks of each plugin run this time
 * @param log where each line of a change is written
 */
export function sayRowChanges(stateDirectory: string, rows: PluginRows, log: LineLog): void {
  const { lines, said } = changesOf(readSaid(stateDirectory), rows);
  if (lines.length === 0) return;
  for (const line of lines) log(line);
  recordSaid(stateDirectory, said);
}

function recordSaid(stateDirectory: string, said: Said): void {
  try {
    writeRecord(stateDirectory, said);
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Not recorded: the next run says it again.
  }
}

function writeRecord(stateDirectory: string, said: Said): void {
  const scratch = join(stateDirectory, `${SAID_FILE}.${process.pid}.tmp`);
  writeFileSync(scratch, `${JSON.stringify(said)}\n`);
  renameSync(scratch, join(stateDirectory, SAID_FILE));
}

/**
 * What `<stateDirectory>/plugin-rows-said.json` holds: empty when it is absent or cannot be read.
 * @param stateDirectory the board's state folder
 */
function readSaid(stateDirectory: string): Said {
  try {
    return parseSaid(readFileSync(join(stateDirectory, SAID_FILE), "utf8"));
  } catch {
    return {};
  }
}

function parseSaid(text: string): Said {
  const recorded: unknown = JSON.parse(text);
  if (recorded === null || typeof recorded !== "object" || Array.isArray(recorded)) return {};
  return Object.fromEntries(Object.entries(recorded).filter(([, detail]) => typeof detail === "string"));
}

/**
 * What to say of `rows`, given what was said: a line for each row that fails and was not said with that detail, and one for each row said failing that passes now; and what has been said after it. PURE.
 * A plugin not checked in this run keeps what was said of it, as nothing is known of it then.
 * @param said the failing rows the board has said, by `<plugin>/<row>`
 * @param rows the checks of each plugin run this time
 */
export function changesOf(said: Said, rows: PluginRows): RowChanges {
  const lines: string[] = [];
  for (const [plugin, checks] of Object.entries(rows)) {
    for (const check of checks) noteCheck({ plugin, check, said, lines });
  }
  return { lines, said: nextSaid(said, rows) };
}

function nextSaid(said: Said, rows: PluginRows): Said {
  const kept = Object.fromEntries(Object.entries(said).filter(([key]) => !Object.hasOwn(rows, key.split("/", 1)[0])));
  const failing = Object.entries(rows).flatMap(([plugin, checks]) => checks.filter((check) => !check.ok).map((check) => [`${plugin}/${check.name}`, check.detail] as const));
  return { ...kept, ...Object.fromEntries(failing) };
}

function noteCheck({ plugin, check, said, lines }: CheckNote): void {
  const key = `${plugin}/${check.name}`;
  if (!check.ok && said[key] !== check.detail) lines.push(`plugin ${plugin}: ${check.name} fails: ${check.detail}${check.fix === null ? "" : ` (fix: ${check.fix})`}`);
  else if (check.ok && Object.hasOwn(said, key)) lines.push(`plugin ${plugin}: ${check.name} passes now`);
}
