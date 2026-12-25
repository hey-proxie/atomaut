/** The options of a held pull request in the fixtures: how long before the tick the hold was taken, and the condition it waits for. */
export type HeldPrOptions = { minutes?: number; condition?: string };

/** The options of a target row in the fixtures: the label names it carries. */
export type TargetRowOptions = { labels?: string[] };

/** One gate tick over the open pull requests and rows, at the time it runs. */
export type TickOptions = { prs: Record<string, unknown>[]; rows: Record<string, unknown>[]; at?: number };
