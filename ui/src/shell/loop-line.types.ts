import type { BoardLoadView } from "../../../src/ticket-mode/board-load/board-load.types.ts";
import type { HealthFigures } from "../../../src/ticket-mode/instance-health/health-figures.ts";
import type { LoopReading } from "../../../src/ticket-mode/instance-health/loop-delay.types.ts";
import type { WatchdogView } from "../../../src/ticket-mode/instance-health/watchdog-record.types.ts";

/** What the two `/api/health` reads gave: the instance's request thread and board loop, and the page service's own loop, each only when it was read. */
export type LoopHealth = Readonly<{ requests?: LoopReading; board?: LoopReading; page?: LoopReading; figures?: HealthFigures; watchdog?: WatchdogView; load?: BoardLoadView }>;

/**
 * The lines under the connection pill: the loop's words, whether they warn, and the tooltip; then the rolling figures (A11-363) and the board's own load (HEY-274) as `details`, one short line each, and `flags`, a sentence for each
 * figure over its limit (a loop p99 over 100 ms, call failures over 1%, a watchdog restart in the last day).
 */
export type LoopLine = Readonly<{ text: string; warn: boolean; title: string; details: readonly string[]; flags: readonly string[] }>;
