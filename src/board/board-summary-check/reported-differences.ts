/**
 * Where two readings of the record differ, entry by entry.
 */

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { isShaped } from "../../lib/shaped.ts";
import { REPORTED } from "./reported-record.ts";

/** Identity field per array section, so a difference names an ENTRY a reader recognises. */
const ARRAY_IDENTITY = ({ gates: "command", achievements: "issue" } as Record<string, string>);

/**
 * Key order is not a value; this makes two spellings of one record compare equal.
 * @param value the value to compare
 */
const canonical = (value: unknown) => JSON.stringify(value, (_key, nestedValue) =>
  nestedValue && typeof nestedValue === "object" && !Array.isArray(nestedValue)
    ? Object.fromEntries(Object.keys(nestedValue).toSorted(compareCodeUnits).map((k) => [k, nestedValue[k]]))
    : nestedValue);

/**
 * Names the entries that differ, not a bare "the file differs", so a reader sees in one line whether it matters.
 * Entries are keyed on each section's identity field, not on array position: inserting one entry would otherwise re-label every entry after it. An item with no identity field is keyed by its content, so it reads as added or removed.
 * Compared canonically, since key order and indentation are not values. An unreadable side is its own answer, because diffing against a parse failure would report every entry as differing.
 * @param localText the record in the working tree
 * @param remoteText the record on `origin/main`
 */
export function reportedDifferences(localText: string, remoteText: string): string[] {
  const parsed = [["your tree", localText], ["origin/main", remoteText]].map(([where, text]) => {
    try {
      return { where, value: JSON.parse(text) };
    } catch (error) {
      return { where, value: null, broken: `${where}: ${REPORTED} is not valid JSON (${String(error).slice(0, 80)})` };
    }
  });
  const broken = parsed.filter((p) => p.broken).map((p) => (p.broken as string));
  if (broken.length > 0) return broken;
  return sectionDifferences(parsed[0].value, parsed[1].value);
}

function sectionDifferences(local: Record<string, unknown> | null, remote: Record<string, unknown> | null) {
  const out: string[] = [];
  const keys = new Set([...Object.keys(local ?? {}), ...Object.keys(remote ?? {})]);
  for (const key of keys) {
    out.push(...keyDifferences(key, local?.[key], remote?.[key]));
  }
  return out;
}

function keyDifferences(key: string, mine: unknown, theirs: unknown): string[] {
  if (Array.isArray(mine) && Array.isArray(theirs)) return arrayDifferences(key, mine, theirs);
  if (mine === undefined) return [`${key} — on origin/main, NOT in your tree`];
  if (theirs === undefined) return [`${key} — in your tree, NOT on origin/main`];
  if (canonical(mine) !== canonical(theirs)) return [`${key} — differs`];
  return [];
}

function arrayDifferences(section: string, localItems: unknown[], remoteItems: unknown[]) {
  const mine = indexEntries(section, localItems);
  const theirs = indexEntries(section, remoteItems);
  const out: string[] = [];
  for (const [id, item] of mine) {
    if (!theirs.has(id)) out.push(`${section}[${id}] — in your tree, NOT on origin/main`);
    else if (canonical(theirs.get(id)) !== canonical(item)) out.push(`${section}[${id}] — differs`);
  }
  out.push(...entriesOnlyOnOrigin(section, mine, theirs));
  return out;
}

function entriesOnlyOnOrigin(section: string, mine: Map<string, unknown>, theirs: Map<string, unknown>): string[] {
  const out: string[] = [];
  for (const id of theirs.keys()) {
    if (!mine.has(id)) out.push(`${section}[${id}] — on origin/main, NOT in your tree`);
  }
  return out;
}

function indexEntries(section: string, items: unknown[]): Map<string, unknown> {
  const key = ARRAY_IDENTITY[section];
  const named = (item: unknown) => {
    const value = key && isShaped<Record<string, unknown>>(item) ? item[key] : undefined;
    return value === undefined ? canonical(item) : String(value);
  };
  return new Map(items.map((item) => [named(item), item]));
}
