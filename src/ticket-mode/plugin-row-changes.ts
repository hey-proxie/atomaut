import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginCheck } from "../plugins/manifest.ts";

/** The file, in the board's state folder, that keeps the failing rows the board has said. */
export const SAID_FILE = "plugin-rows-said.json";

/** The failing rows said, by `<plugin>/<row>`, with the detail said of each. */
export type Said = Readonly<Record<string, string>>;

/** The checks of each plugin run this time, by the plugin's name. */
export type PluginRows = Readonly<Record<string, readonly PluginCheck[]>>;

/**
 * Says on `log` each change of `rows` since the board last said them, and records what it said, written whole (a temporary file renamed over the record).
 * The page's checks run in a child process with a silent log, so a plugin's own deps.log cannot say the change. The record is kept so a restarted board says nothing it has said.
 * @param stateDir the board's state folder, where the record is kept
 * @param rows the checks of each plugin run this time
 * @param log where each line of a change is written
 */
export function sayRowChanges(stateDir: string, rows: PluginRows, log: (line: string) => void): void {
  const { lines, said } = changesOf(readSaid(stateDir), rows);
  if (lines.length === 0) return;
  for (const line of lines) log(line);
  try {
    const scratch = join(stateDir, `${SAID_FILE}.${process.pid}.tmp`);
    writeFileSync(scratch, `${JSON.stringify(said)}\n`);
    renameSync(scratch, join(stateDir, SAID_FILE));
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Not recorded: the next run says it again.
  }
}

/**
 * What `<stateDir>/plugin-rows-said.json` holds: empty when it is absent or cannot be read.
 * @param stateDir the board's state folder
 */
function readSaid(stateDir: string): Said {
  try {
    const recorded: unknown = JSON.parse(readFileSync(join(stateDir, SAID_FILE), "utf8"));
    if (recorded === null || typeof recorded !== "object" || Array.isArray(recorded)) return {};
    return Object.fromEntries(Object.entries(recorded).filter(([, detail]) => typeof detail === "string"));
  } catch {
    return {};
  }
}

/**
 * What to say of `rows`, given what was said: a line for each row that fails and was not said with that detail, and one for each row said failing that passes now; and what has been said after it. PURE.
 * A plugin not checked in this run keeps what was said of it, as nothing is known of it then.
 * @param said the failing rows the board has said, by `<plugin>/<row>`
 * @param rows the checks of each plugin run this time
 */
export function changesOf(said: Said, rows: PluginRows): Readonly<{ lines: readonly string[]; said: Said }> {
  const next: Record<string, string> = Object.fromEntries(Object.entries(said).filter(([key]) => !(key.split("/")[0] in rows)));
  const lines: string[] = [];
  for (const [plugin, checks] of Object.entries(rows)) {
    checks.forEach(({ name, ok, detail, fix }) => {
      const key = `${plugin}/${name}`;
      if (!ok) {
        next[key] = detail;
        if (said[key] !== detail) lines.push(`plugin ${plugin}: ${name} fails: ${detail}${fix === null ? "" : ` (fix: ${fix})`}`);
      } else if (key in said) {
        lines.push(`plugin ${plugin}: ${name} passes now`);
      }
    });
  }
  return { lines, said: next };
}
