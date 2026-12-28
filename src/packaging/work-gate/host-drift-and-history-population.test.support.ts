/** Test support: what the two `host-drift-and-history-population` test files share. */
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { createClosureMemo, deriveClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import type { ClosureHit } from "../../acceptance-commands/command-classes-and-declarations.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { TOOL_ROOT } from "../tool-copy/copied-tool-fixture.ts";
import type { CarriedAnswerLookup, HistoryScanOptions, LiveTreeCarryOptions, LiveTreeScan } from "./host-drift-and-history-population.types.ts";

/**
 * The name a test file is declared under.
 * @param file the test file, relative to the packaging directory
 */
export function declaredNameOf(file: string): string {
  if (!file.includes("/")) return file;
  const folder = file.slice(0, file.indexOf("/"));
  const name = file.slice(file.lastIndexOf("/") + 1);
  return name.startsWith(`${folder}-`) ? name : `${folder}.test.ts`;
}

/**
 * The population of the live tree at `liveDirectory` and the memo of its scan, which keeps only what each file's closure visited: all that `carriedFromLiveTree` reads.
 */
export function scanLiveTree(liveDirectory: string): LiveTreeScan {
  const memo = createClosureMemo();
  const current = historyChargedTests(liveDirectory, { memo });
  releaseScanCaches(memo);
  return { current, memo };
}

/**
 * The `*.test.ts` files of `packagingDirectory`, its folders included, whose import closure derives a `history` requirement.
 * One memo is shared across the scan, because entries walk mostly the same modules.
 * @param packagingDirectory the directory to scan
 * @param options the scan's options
 * @param options.memo the closure memo shared across the scan
 * @param options.carried the answer for an entry without walking it
 */
export function historyChargedTests(packagingDirectory: string, { memo = createClosureMemo(), carried = () => undefined }: HistoryScanOptions = {}): string[] {
  return readdirSync(packagingDirectory, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".test.ts"))
    .filter((file) => {
      const known = carried(file);
      if (known !== undefined) return known;
      return closureChargesHistory(packagingDirectory, file, memo);
    }).toSorted(compareCodeUnits);
}

export function closureChargesHistory(packagingDirectory: string, file: string, memo: ReturnType<typeof createClosureMemo>): boolean {
  try {
    return deriveClosureRequirements(join(packagingDirectory, file), memo)
      .some((r: ClosureHit) => r.requirement === "history");
  } catch {
    return false;
  }
}

/**
 * The entries of the live tree whose answer the base shares, because the base walk would read the same bytes for them.
 * @param options the live tree's scan state
 * @param options.liveDirectory the live directory
 * @param options.current the entries of the live tree
 * @param options.memo the closure memo shared across the scan
 * @param options.touched the repository-relative paths this change touched, or null
 */
export function carriedFromLiveTree({ liveDirectory, current, memo, touched }: LiveTreeCarryOptions): CarriedAnswerLookup {
  if (touched === null) return () => undefined;
  const touchedHere = new Set([...touched].map((path) => join(TOOL_ROOT, path)));
  return (file) => {
    const visited = memo.visited.get(join(liveDirectory, file));
    return visited === undefined || [...visited].some((read) => touchedHere.has(read)) ? undefined : current.includes(file);
  };
}

/**
 * The sources, syntax trees and scopes of the live tree are over 1 GB, and the base's scan builds its own.
 * @param memo the finished scan's memo
 */
function releaseScanCaches(memo: ReturnType<typeof createClosureMemo>): void {
  for (const cache of [memo.sources, memo.parsed, memo.scopes, memo.edges, memo.texts]) cache.clear();
}
