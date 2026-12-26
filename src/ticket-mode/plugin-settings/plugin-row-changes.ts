import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isLateRow } from "../../plugins/health-read.ts";
import type { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import type { CheckNote, PluginRows, RowChanges, RowSinks, Said } from "./plugin-row-changes.types.ts";

/** How often the late checks of a plugin are taken to be asked again. */
const CHECKS_EVERY_MS = 60 * 60_000;

/** The file, in the board's state folder, that keeps the failing rows the board has said. */
export const SAID_FILE = "plugin-rows-said.json";

/**
 * Says on `log` each change of `rows` since the board last said them, and records what it said, written whole (a temporary file renamed over the record).
 * The page's checks run in a child process with a silent log, so a plugin's own deps.log cannot say the change. The record is kept so a restarted board says nothing it has said.
 * @param stateDirectory the board's state folder, where the record is kept
 * @param rows the checks of each plugin run this time
 * A plugin whose only row says its checks did not finish was not checked in this run: what was said of its other rows is kept, and the late row is told to `reads`, the rule of repeated reads (HEY-448).
 * @param sinks where what is found is said
 * @param sinks.log where each line of a change is written
 * @param sinks.reads the rule of repeated reads
 */
export function sayRowChanges(stateDirectory: string, rows: PluginRows, { log, reads }: RowSinks): void {
  const { lines, said } = changesOf(readSaid(stateDirectory), checkedOf(rows, reads));
  if (lines.length === 0) return;
  for (const line of lines) log(line);
  recordSaid(stateDirectory, said);
}

/** The plugins of `rows` that were checked, telling `reads` of each that was not. */
function checkedOf(rows: PluginRows, reads: Pick<RepeatedReads, "missed" | "answered">): PluginRows {
  return Object.fromEntries(Object.entries(rows).filter(([plugin, checks]) => {
    const key = `plugin-checks ${plugin}`;
    const late = checks.length === 1 && isLateRow(plugin, checks[0]!) ? checks[0] : undefined;
    if (late === undefined) reads.answered(key);
    else reads.missed({ key, words: `plugin ${plugin} fails: ${late.detail}${late.fix === null ? "" : ` (fix: ${late.fix})`}`, undone: "a plugin's checks are not run", everyMs: CHECKS_EVERY_MS });
    return late === undefined;
  }));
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
