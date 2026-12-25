/**
 * Spans of time: the working stretches of the turns, joined, and the classification of a stretch into working, waiting and unexplained.
 */
import type { TraceEvent } from "../store.ts";
import { type Span, type Wait, type WaitSource, type WorkingAndWaits } from "./index.types.ts";
import type { ClaimedWaits, ClassifiedSpan } from "./spans.types.ts";

/**
 * The span of one turn: its wall-clock before its end, or nothing when the store has none.
 * A turn's span is its `wallClockMs` before its end, which the store infers. A long tool call is in no turn's span, and a turn with no `wallClockMs` adds tokens and dollars but no time.
 * @param turn the turn's event
 */
export const turnSpan = (turn: TraceEvent): Span => [turn.at - Math.max(0, turn.wallClockMs ?? 0), turn.at];

export const lengthOf = (spans: Span[]) => spans.reduce((sum, [from, to]) => sum + (to - from), 0);

/**
 * Every moment of `span` as WORKING, WAITING (by the first source that claims it) or unexplained.
 * Unexplained time is never folded into working.
 * @param span the stretch to classify
 * @param input the working stretches and the sources of waits
 * @param input.working the turns' spans, joined
 * @param input.sources the waits, in the order they claim a moment
 */
export function classify(span: Span, { working, sources }: WorkingAndWaits): ClassifiedSpan {
  const whole = normalize([span]);
  const worked = intersect(whole, working);
  const { waits, rest } = claimWaits(minus(whole, worked), sources);
  return { workingMs: lengthOf(worked), waits, unexplainedMs: lengthOf(rest) };
}

function claimWaits(unclaimed: Span[], sources: WaitSource[]): ClaimedWaits {
  const waits: Wait[] = [];
  let rest = unclaimed;
  for (const source of sources) rest = claimFrom(source, rest, waits);
  return { waits, rest };
}

/** What `source` claims of `rest` becomes a wait, pushed on `waits`; the part no source has claimed yet is returned. */
function claimFrom(source: WaitSource, rest: Span[], waits: Wait[]): Span[] {
  const hit = intersect(rest, source.spans);
  if (hit.length === 0) return rest;
  waits.push({ source: source.source, label: source.label, inferred: source.inferred, evidence: source.evidence, ms: lengthOf(hit) });
  return minus(rest, hit);
}

/**
 * Sorted, overlapping and touching spans joined, empty ones dropped.
 * @param spans the spans to join
 */
export function normalize(spans: Span[]): Span[] {
  const joined: Span[] = [];
  const ordered = spans.filter(([a, b]) => b > a).toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [from, to] of ordered) {
    const last = joined.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

/** The parts of `spans` that are not in `cuts`. Both are normalized. */
function minus(spans: Span[], cuts: Span[]): Span[] {
  return spans.flatMap((span) => piecesLeft(span, cuts));
}

function piecesLeft([start, to]: Span, cuts: Span[]): Span[] {
  const left: Span[] = [];
  let from = start;
  for (const [cutFrom, cutTo] of cuts) {
    if (cutFrom > from && cutFrom < to && cutTo > from) left.push([from, cutFrom]);
    if (cutFrom < to) from = Math.max(from, cutTo);
  }
  if (from < to) left.push([from, to]);
  return left;
}

/** The parts of `left` that are in `right`. Both are normalized. */
function intersect(left: Span[], right: Span[]): Span[] {
  const both: Span[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    both.push(...overlapOf(left[leftIndex], right[rightIndex]));
    if (left[leftIndex][1] < right[rightIndex][1]) leftIndex += 1;
    else rightIndex += 1;
  }
  return both;
}

function overlapOf(one: Span, other: Span): Span[] {
  const from = Math.max(one[0], other[0]);
  const to = Math.min(one[1], other[1]);
  return to > from ? [[from, to]] : [];
}
