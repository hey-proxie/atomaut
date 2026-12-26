import type { HealthFigures } from "../instance-health/health-figures.ts";

/** The figures a ticket may name. */
export type FigureId = "sync-holds" | "loop-p99" | "linear-failures" | "github-failures";

/** How a figure's number is written: milliseconds, holds in the last hour, or failures per 100 calls (a percentage). */
export type Unit = "ms" | "an hour" | "%";

/** One figure the board serves: its id, the words it is said with, its unit, the line words that name it, and its reading. */
export type FigureDefinition = Readonly<{
  id: FigureId;
  /** The words the board says the figure with. */
  name: string;
  unit: Unit;
  /** What a ticket's line may call it, tried on the line's lower-case words. */
  called: RegExp;
  /** The figure's reading in the health figures, or null when there is nothing to read yet: a failure rate over fewer than {@link MIN_CALLS} calls. */
  read: (figures: HealthFigures) => number | null;
}>;

/** What the board does with a figure: the one a ticket names, the threshold it must stay under, and how long the board watches it after release. */
export type FigureSpec = Readonly<{ figure: FigureId; threshold: number; windowMs: number }>;

/** What a ticket's `Figure:` line gave: a spec, no line at all, or why the line the board found is refused. */
export type Parsed = Readonly<{ kind: "figure"; spec: FigureSpec }> | Readonly<{ kind: "none" }> | Readonly<{ kind: "refused"; why: string }>;

/** A ticket's `Figure:` line the board refuses, with the reason it says. */
export type Refusal = Extract<Parsed, Readonly<{ kind: "refused" }>>;
