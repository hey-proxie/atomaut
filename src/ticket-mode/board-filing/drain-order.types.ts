import type { SEVERITIES } from "./drain-order.ts";
/** How much a filing matters: a defect, a silent failure, a follow-up, or a docs change. */
export type Severity = (typeof SEVERITIES)[number];

/** What the order reads of a filing or a group of them: whether a person released it, its severity when it is marked, and since when it has waited. */
export type Drainable = Readonly<{ released: boolean; severity?: Severity; since: number }>;

/** A filing known only by its name. */
export type NamedFiling = { name: string };
