/** Test support: what the two `live-tree-independence` test files share. */
import type { TapLineRecord, Verdicts } from "./live-tree-independence.types.ts";

export const show = (verdict: boolean | undefined): string => (verdict === undefined ? "absent" : (verdict ? "green" : "RED"));

/**
 * The tests whose verdict differs between two runs, or exists in one only. Empty means the two agree.
 * @param first the verdicts of the first run
 * @param second the verdicts of the second run
 */
export function differences(first: Verdicts, second: Verdicts): string[] {
  const keys = new Set([...first.keys(), ...second.keys()]);
  return [...keys].filter((key) => first.get(key) !== second.get(key)).map((key) => `${key}: ${show(first.get(key))} -> ${show(second.get(key))}`);
}

export const scratchDirectories: string[] = [];

/**
 * Every `ok`/`not ok` line of a TAP stream, keyed by file, nesting depth, title and the ordinal of repeats, so two runs compare test by test.
 * @param file the basename the keys start with
 * @param tap the TAP output of one child run
 */
export function parseTap(file: string, tap: string): Map<string, boolean> {
  const verdicts = new Map<string, boolean>();
  const seen = new Map<string, number>();
  for (const line of tap.split("\n")) recordTapLine({ file, line, verdicts, seen });
  return verdicts;
}

export function recordTapLine({ file, line, verdicts, seen }: TapLineRecord): void {
  const match = /^(\s*)(not ok|ok) \d+ - (.*?)(?: # (?:SKIP|TODO).*)?$/.exec(line);
  if (!match) return;
  const [, indent, status, title] = match;
  const base = `${file} | ${indent.length / 4} | ${title}`;
  const ordinal = seen.get(base) ?? 0;
  seen.set(base, ordinal + 1);
  verdicts.set(`${base} | #${ordinal}`, status === "ok");
}
