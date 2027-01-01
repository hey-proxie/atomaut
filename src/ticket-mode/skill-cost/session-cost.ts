/**
 * One session's cost: its turns divided into the spans of the skills it called, its helpers added to the span they started in, and the Stop hooks' firings. PURE.
 */
import type { Turn } from "../outcomes/index.types.ts";
import type { Carried, Measured, SpanBook } from "./session-cost.types.ts";
import { Walk } from "./session-walk.ts";
import type { OpenSpan, Placed } from "./session-walk.types.ts";
import type { SessionCost, Span } from "./skill-cost.types.ts";
import { SpendBook } from "./spend-book.ts";
import { contextOf, helperParts, NO_TOKENS, partsOf, totalParts, unitsOf, WRITE_UNITS } from "./units.ts";

/** What was read of one session, `measured`, as its cost. */
export function sessionCost(measured: Measured): SessionCost {
  const { ticket, session, turns, events, helpers, unread } = measured;
  const walk = new Walk(turns);
  for (const event of events) walk.take(event);
  const tally = new Tally(walk.spans);
  for (const placed of walk.placed) tally.turn(placed);
  for (const helper of helpers) tally.helper(helper);
  const model = walk.placed[0]?.turn.model ?? "unknown";
  const spans = tally.books.entries().map(([open, book]) => spanOf(open, book, model)).toArray();
  return { ticket, session, total: tally.total.spend, spans, stops: walk.stops, unread, helpers: helperTotals(helpers) };
}

/** A session's turns being added up: the whole, and each span's share. */
class Tally {
  readonly total = new SpendBook();
  readonly books: ReadonlyMap<OpenSpan, SpanBook>;
  readonly #carried = new Map<OpenSpan, Carried>();

  constructor(spans: readonly OpenSpan[]) {
    this.books = new Map(spans.map((span) => [span, { spend: new SpendBook(), fixingUnits: 0 }]));
  }

  turn(placed: Placed): void {
    const { turn, span, instructions, isFixing } = placed;
    const spend = { tokens: turn.tokens, parts: partsOf(turn.tokens, { carried: this.#carriedBy(placed), instructions, held: span?.held ?? 0 }) };
    this.total.add(turn.model, spend);
    const book = span === undefined ? undefined : this.books.get(span);
    if (book === undefined) return;
    book.spend.add(turn.model, spend);
    if (isFixing) book.fixingUnits += totalParts(spend.parts);
  }

  /** For a `placed` turn: the context of its span's first turn, or of its first since the conversation was last compacted, which is what it then carries; a turn outside every span carries all of its own. */
  #carriedBy(placed: Placed): number {
    const { turn, span, compactions } = placed;
    const context = contextOf(turn.tokens);
    if (span === undefined) return context;
    const known = this.#carried.get(span);
    if (known?.compactions === compactions) return known.tokens;
    this.#carried.set(span, { compactions, tokens: context });
    return context;
  }

  /** Adds a helper's `turns`: it belongs to the span that was open when its first turn was made. */
  helper(turns: readonly Turn[]): void {
    const startedAt = turns[0]?.at ?? NaN;
    const host = this.books.entries().find(([open]) => !open.isNested && startedAt >= open.from && startedAt < open.to)?.[1];
    const answered = turns.filter((turn) => unitsOf(turn.tokens) > 0);
    for (const { model, tokens } of answered) {
      const spend = { tokens, parts: helperParts(tokens) };
      for (const book of [this.total, host?.spend]) book?.add(model, spend);
    }
  }
}

/** The span's row: what `open` was, what `book` added up, and under `model` for a nested one. */
function spanOf(open: OpenSpan, book: SpanBook, model: string): Span {
  const { skill, nth, before, isNested } = open;
  const spend = isNested ? nestedSpend(open, model) : book.spend.spend;
  return { skill, nth, ...(before !== undefined && { before }), ...(isNested && { isNested }), spend, fixingUnits: book.fixingUnits };
}

/** A nested skill's row: its `instructions`, written to the cache once, under the session's `model`. */
function nestedSpend({ instructions }: OpenSpan, model: string): Span["spend"] {
  const book = new SpendBook();
  book.add(model, { tokens: { ...NO_TOKENS, cacheWrite1h: instructions }, parts: { instructions: instructions * WRITE_UNITS, carried: 0, code: 0, output: 0, helpers: 0 } });
  return book.spend;
}

/** How many `helpers` there were, and their units. */
const helperTotals = (helpers: Measured["helpers"]): SessionCost["helpers"] =>
  ({ count: helpers.length, units: helpers.flat().reduce((sum, { tokens }) => sum + unitsOf(tokens), 0) });
