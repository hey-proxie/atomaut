import type { ThreadBoard } from "../board-thread.types.ts";
import type { HealthFigures } from "../instance-health/health-figures.ts";
import type { HealthView } from "../instance-health/health-route.types.ts";

/** What the pool reads: the figures as they are now, or null before the reader is pointed at a board. */
export type ServedFigures = Readonly<{ read: () => HealthFigures | null; pointAt: (board: Pick<ThreadBoard, "pool">, health: () => HealthView, startedAt: number) => void }>;

/** The clock the served figures are read at, in milliseconds. */
export type Clock = () => number;

/** The figures of the board as they are read now, or null when there are none. */
export type FigureSource = () => HealthFigures | null;
