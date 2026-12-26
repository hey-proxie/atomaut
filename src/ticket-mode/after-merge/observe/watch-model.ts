// @ts-check
/** The shape of a board check's watch and of the specs a plan gives it, the windows those specs close on, and the facts the readers hand in, with the constants they share. Nothing here reads a file or the clock. */
import { weekStart, WEEK_MS } from "../../ci-spend/ledger.ts";
import type { ComparedWeeks, ObserveSpec, Watch, WindowedSpec } from "./watch-model.types.ts";

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** The longest window a spec may name. */
export const WINDOW_MAX_MS = 31 * DAY_MS;

/** The shortest window of a `ci-total` spec: the two weeks it compares. */
export const CI_TOTAL_WINDOW_MIN_MS = 2 * WEEK_MS;

/** How long after the second week of a `ci-total` window it is judged: its last runs have to complete, be read and reach the ledger. It is the longest a hosted job may run. */
const CI_TOTAL_SETTLE_MS = 6 * HOUR_MS;

/** The shortest window of a `loop-hour` spec: the hour it judges. */
export const LOOP_HOUR_WINDOW_MIN_MS = HOUR_MS;

/** The kinds of the second family. */
export const WINDOWED_KINDS: readonly string[] = ["run-log", "merge-queue", "ci-history", "doctor", "release-assets", "stack-merge", "ci-total", "loop-hour"] satisfies readonly WindowedSpec["kind"][];

/**
 * Whether a spec is of the second family. PURE.
 * @param spec the spec to test
 */
export const isWindowed = (spec: ObserveSpec): spec is WindowedSpec => WINDOWED_KINDS.includes(spec.kind);

/**
 * How long the board watches for an event that has to happen (the first four specs) before it hands the check to an agent: a week from when it began to watch.
 * A person's session is no runner, so a check whose event never came goes to an agent.
 */
export const EVENT_WATCH_MS = 7 * DAY_MS;

/**
 * When a watched check's window closes, from its `spec`, when it `began` and when the board began to watch it (`from`): its length from when it began, or from `from` while the change is not installed yet; for an event spec,
 * {@link EVENT_WATCH_MS} from `from`. PURE.
 */
export const windowEnd = ({ spec, began, from }: Watch): number => (isWindowed(spec) ? windowedEnd(spec, began ?? from) : from + EVENT_WATCH_MS);

/** When the window of `spec` begun at `start` closes. A `ci-total` window stays open until the second week it compares is judged, however short it was written. PURE. */
const windowedEnd = (spec: WindowedSpec, start: number): number => (spec.kind === "ci-total" ? Math.max(start + spec.windowMs, comparedWeeks(start).judgedAt) : start + spec.windowMs);

/** The two weeks a `ci-total` window begun at `began` compares: the first whole ISO week from then on and the one after it, and when they are judged. Nothing from before `began` is in them. PURE. */
export function comparedWeeks(began: number): ComparedWeeks {
  const first = weekStart(began) === began ? began : weekStart(began) + WEEK_MS;
  return { first, second: first + WEEK_MS, judgedAt: first + 2 * WEEK_MS + CI_TOTAL_SETTLE_MS };
}

export const PULL_URL = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+$/;
