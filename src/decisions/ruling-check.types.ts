import type { ReadableWait } from "../holds/wait-condition.ts";

/** One check of a ruling: a reference to one item, a row body that matches a pattern, a pull request label, or a row label with exceptions. */
export type Check = { kind: "ref", text: string, wait: ReadableWait } | { kind: "row-body", text: string, pattern: RegExp } | { kind: "pr-label", text: string, label: string } | { kind: "row-label", text: string, label: string, except: number[] };

/** A ruling the tick holds: what it says, on which issue, by which session, and when it was recorded and offered. */
export type Ruling = { id: string, on: number, by: string, at: number, checks: string[], grace: number, resolved: boolean, offeredAt: number | null };

/** A check as it was parsed, or why it is not in the vocabulary. */
export type ParsedCheck = { ok: true; check: Check; } | { ok: false; why: string; };

/** One line of the record file: a ruling when it has no `event`, or else what happened to the ruling of its `id`. */
export type RecordLine = { id: string; event?: string; on: number; by: string; at: string; check: string[]; grace: number };
