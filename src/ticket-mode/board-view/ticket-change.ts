// @ts-check
/** This file imports nothing, so the page runs it as it is. */
import { clockOf } from "./update-banner.ts";
import type { DiffLine, DiffWalk, DiffWalkStep, LearnedText, TicketChangeOf, TicketChangeView } from "./ticket-change.types.ts";




/** The words a queued run says when its plan was written against a description that has since changed. */
export const STALE_PLAN_LINE = "ticket changed since plan, re-planning first";
/** The words a planning run says when it plans again because the ticket changed. */
export const REPLANNING_LINE = "planning (ticket changed)";

/**
 * The line that says a run's ticket changed, or null. PURE.
 * @param entry the run's fields the lines read
 */
export const ticketChangeLine = (entry: TicketChangeView): string | null => ticketChangeOf(entry)?.line ?? null;

/**
 * What changed in a run's ticket, and the line that says so: a queued run whose plan is stale, a planning run re-planning, or a live run the change was sent to. Null for a run with no change to show, and for a finished
 * one, whose next round's brief carries the new text. PURE.
 * @param entry the run's fields the lines read
 */
export function ticketChangeOf(entry: TicketChangeView): TicketChangeOf | null {
  if (entry.phase === "finished") return null;
  if (entry.ticketChange !== undefined) return { line: entry.plan === undefined ? STALE_PLAN_LINE : REPLANNING_LINE, change: entry.ticketChange };
  const sent = entry.ticketChanges?.at(-1);
  const isNoChangeToShow = sent === undefined || (entry.phase !== "running" && entry.phase !== "starting");
  if (isNoChangeToShow) return null;
  return { line: `ticket changed: sent to the worker at ${clockOf(sent.at)}`, change: sent };
}

/**
 * The one line a queued run shows for what it learns from its blockers, or null: "learns from A11-165 (#3 merged), A11-166 (#4 merged)". PURE.
 * @param entry the run's fields the lines read
 */
export function learnsLine(entry: TicketChangeView): string | null {
  const pulls = learnsFrom(entry);
  return pulls.length === 0 ? null : `learns from ${pulls.map(({ text }) => text).join(", ")}`;
}

/**
 * The pull requests a queued run's planner learns from, each with the words that name it (`A11-165 (#3 merged)`) and its address, in the order they were learned. PURE.
 * @param entry the run's fields the lines read
 */
export function learnsFrom(entry: TicketChangeView): readonly LearnedText[] {
  if (entry.phase !== "queued") return [];
  return Object.entries(entry.learned ?? {}).map(([url, { key, number }]) => ({ text: `${key} (#${number} merged)`, url }));
}


/**
 * The line diff of two descriptions: the lines of the longest common run kept as they are, the old lines that are gone `removed`, and the new lines `added`, in reading order. A line is compared with its
 * trailing space trimmed, so the tracker's line ends do not read as edits. PURE.
 * @param before the description before the change
 * @param after the description after the change
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const old = linesOf(before);
  const next = linesOf(after);
  const common = commonRuns(old, next);
  let walk: DiffWalk = { lines: [], oldAt: 0, nextAt: 0 };
  while (walk.oldAt < old.length && walk.nextAt < next.length) {
    walk = stepWalk({ walk, old, next, common });
  }
  walk.lines.push(...old.slice(walk.oldAt).map((text): DiffLine => ({ kind: "removed", text })), ...next.slice(walk.nextAt).map((text): DiffLine => ({ kind: "added", text })));
  return walk.lines;
}


function linesOf(text: string): string[] {
  return text.replaceAll('\r\n', "\n").split("\n").map((line) => line.trimEnd());
}

function commonRuns(old: readonly string[], next: readonly string[]): number[][] {
  const common = Array.from({ length: old.length + 1 }, () => Array.from({ length: next.length + 1 }, () => 0));
  for (let oldAt = old.length - 1; oldAt >= 0; oldAt -= 1) {
    for (let nextAt = next.length - 1; nextAt >= 0; nextAt -= 1) common[oldAt][nextAt] = old[oldAt] === next[nextAt] ? common[oldAt + 1][nextAt + 1] + 1 : Math.max(common[oldAt + 1][nextAt], common[oldAt][nextAt + 1]);
  }
  return common;
}

function stepWalk({ walk, old, next, common }: DiffWalkStep): DiffWalk {
  const kind = stepKind({ walk, old, next, common });
  walk.lines.push({ kind, text: kind === "added" ? next[walk.nextAt] : old[walk.oldAt] });
  return { lines: walk.lines, oldAt: walk.oldAt + (kind === "added" ? 0 : 1), nextAt: walk.nextAt + (kind === "removed" ? 0 : 1) };
}

function stepKind({ walk, old, next, common }: DiffWalkStep): DiffLine["kind"] {
  if (old[walk.oldAt] === next[walk.nextAt]) return "same";
  return common[walk.oldAt + 1][walk.nextAt] >= common[walk.oldAt][walk.nextAt + 1] ? "removed" : "added";
}
