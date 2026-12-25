/**
 * Codex's limits as core reads them for the board, `doctor` and the reviewer plugin, which imports no code of core's and is handed {@link codexLimitHelpers} (HEY-397).
 */
import { codexSessionsDirectoryOf, readCodexHistory, readCodexLimits } from "./codex-limits.ts";
import { PACE_OVER_MS, paceOf, spentWindows } from "./limit-rules.ts";
import { limitsSaid } from "./limit-words.ts";
import type { ReviewLimits } from "./limit-words.types.ts";
import type { Clock, Environment, KeptAnswer, KeptRead, ReviewLimitsGiven, ReviewSetting } from "./review-limits.types.ts";

/** How long the board's host read keeps a reading, so that a `check_in` does not read the session files each time. */
const KEPT_MS = 60_000;

/**
 * What is reported of the limits of the Codex home `environment` names, read now.
 * @param environment the environment the Codex home is read from
 * @param options the setting and the time
 * @param options.fallback whether Claude Code is set to review while Codex is spent
 * @param options.now the time of the read
 */
export async function readReviewLimits(environment: Environment, { fallback, now }: ReviewLimitsGiven): Promise<ReviewLimits> {
  const { limits, history } = await readCodexHistory(codexSessionsDirectoryOf(environment), now - PACE_OVER_MS);
  if (limits.kind !== "read") return { limits, fallback, pace: { fiveHour: "unknown", week: "unknown" } };
  return { limits, fallback, pace: { fiveHour: paceOf(limits, "fiveHour", { history, now }), week: paceOf(limits, "week", { history, now }) } };
}

/**
 * `read`, with its answer kept for {@link KEPT_MS}.
 * @param read the read to keep
 * @param now the clock
 */
export function keptForAMinute<T>(read: KeptRead<T>, now: Clock = Date.now): KeptRead<T> {
  let kept: KeptAnswer<T> | undefined;
  return () => {
    if (kept === undefined || now() - kept.at >= KEPT_MS) kept = { at: now(), answer: read() };
    return kept.answer;
  };
}

/** What a reviewer plugin is handed of the limits: the reading a start is chosen by, when a window is spent, and `doctor`'s line. */
export const codexLimitHelpers = Object.freeze({
  read: (environment: Environment) => readCodexLimits(codexSessionsDirectoryOf(environment)),
  spentWindows,
  said: async (environment: Environment, { fallback }: ReviewSetting) => {
    const now = Date.now();
    return limitsSaid(await readReviewLimits(environment, { fallback, now }), now);
  },
});

/** The type of {@link codexLimitHelpers}. */
export type CodexLimitHelpers = typeof codexLimitHelpers;
