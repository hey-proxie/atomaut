import type { ReadableWait, WaitFacts } from "../holds/wait-condition.ts";
import type { WaitItem } from "../holds/wait-condition.types.ts";

/** One check of a ruling: a reference to one item, a row body that matches a pattern, a pull request label, or a row label with exceptions. */
export type Check = { kind: "ref", text: string, wait: ReadableWait } | { kind: "row-body", text: string, pattern: RegExp } | { kind: "pr-label", text: string, label: string } | { kind: "row-label", text: string, label: string, except: number[] };

/** A check that reads a population of items, not one reference. */
export type PopulationCheck = Exclude<Check, { kind: "ref"; }>;

/** A ruling the tick holds: what it says, on which issue, by which session, and when it was recorded and offered. */
export type Ruling = { id: string, on: number, by: string, at: number, checks: string[], grace: number, resolved: boolean, offeredAt: number | null };

/** What the check is read against: the open rows and pull requests (`null` is a list the tick could not read) and the facts of the single-reference checks. */
export type World = { rows: WaitItem[] | null, prs: WaitItem[] | null, facts: WaitFacts };

/** The verdict of a ruling's checks, and the items that fail it. */
export type Reading = { verdict: "pass" | "fail" | "unknown", failing: string[] };

/** A check as it was parsed, or why it is not in the vocabulary. */
export type ParsedCheck = { ok: true; check: Check; } | { ok: false; why: string; };

/** What the tick does with one unresolved ruling, with its reading. */
export type RulingSettlement = { ruling: Ruling; action: "took-effect" | "offer" | "wait"; reading: Reading; };
