/** How many suppressed instances one rule holds in one file, when the file records a count for it. */
export type SuppressionCount = { count?: number };

/** `eslint-suppressions.json`'s shape: each file, each rule that file reports, and how many times it reports it. */
export type Suppressions = Record<string, Record<string, SuppressionCount>>;

/** How many suppressed instances a rule holds in all, and how many files report it. */
export type RuleTotals = { instances: number; files: number };

/** A count of suppressed instances, alone, for ordering rules and files by how much debt they hold. */
export type Instances = { instances: number };

/** One rule's share of the debt: how many suppressed instances, how many files report it, and its share of the total. */
export interface RuleRow {
  rule: string;
  instances: number;
  files: number;
  share: number;
}

/** One file's share: the file's path and how many suppressed instances it holds. */
export interface FileRow {
  file: string;
  instances: number;
}

/** The whole debt: the totals, the rules most-first, and the `top` files holding the most. */
export interface Report {
  totalInstances: number;
  files: number;
  rules: number;
  byRule: RuleRow[];
  topFiles: FileRow[];
}

/** The CLI as parsed: `--json`, and `--top` a whole number of 0 or more. */
export interface Options {
  json: boolean;
  top: number;
}

/** The flags as parseArgs reads them: `json` when `--json` is given, and `top` the text after `--top`. */
export type ParsedFlags = { json?: boolean; top?: string };
