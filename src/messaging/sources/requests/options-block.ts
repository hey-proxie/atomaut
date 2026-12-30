/** The `chairman-options` block of a brief, read into its buttons. */
import type { ChairmanOption, OptionsReading } from "./options-block.types.ts";

const OPTIONS_BLOCK = /<!--\s*chairman-options:([\s\S]*?)-->/g;
const OPTION_ID = /^[A-Za-z0-9_-]{1,16}$/;
const MAX_OPTION_LABEL = 64;

/**
 * The machine-readable options block of a brief: `<!-- chairman-options: A=first-publish token; B=publish by hand -->`.
 *
 * **ALL OR NOTHING.** One bad entry yields no options and a reason, never the entries around it: a button row missing the option the
 * chairman meant to press is a quieter wrong than none. Absent is not malformed (`problem: null`), because most briefs offer no choice.
 * `body`: the whole comment
 */
export function parseChairmanOptions(body: string): OptionsReading {
  const blocks = body.matchAll(OPTIONS_BLOCK).toArray();
  if (blocks.length === 0) return { options: [], problem: null };
  if (blocks.length > 1) return { options: [], problem: `${blocks.length} chairman-options blocks in one comment; there must be one` };
  const entries = blocks[0][1].split(";").map((entry) => entry.trim()).filter((entry) => entry !== "");
  if (entries.length === 0) return { options: [], problem: "the chairman-options block is empty" };
  return optionsFrom(entries);
}

function optionsFrom(entries: string[]): OptionsReading {
  const options: ChairmanOption[] = [];
  for (const entry of entries) {
    const problem = addOption(options, entry);
    if (problem !== null) return { options: [], problem };
  }
  return { options, problem: null };
}

/** Adds `entry` to `options`; returns why it cannot be added, or null. */
function addOption(options: ChairmanOption[], entry: string): string | null {
  const separator = entry.indexOf("=");
  const id = separator === -1 ? "" : entry.slice(0, separator).trim();
  const label = separator === -1 ? "" : entry.slice(separator + 1).trim();
  if (!OPTION_ID.test(id)) return `option ${JSON.stringify(entry)} has no id of 1-16 letters, digits, - or _ before "="`;
  if (label === "" || label.length > MAX_OPTION_LABEL) return `option ${id} needs a label of 1-${MAX_OPTION_LABEL} characters`;
  if (options.some((seen) => seen.id === id)) return `option id ${id} appears twice`;
  options.push({ id, label });
  return null;
}
