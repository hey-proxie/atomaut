/**
 * `120,000` cache-read tokens on a per-row instance's own last turn (#2688, chairman via `ceo`,
 * 2026-09-27) -- the `ceo`-chosen number the chairman's brief invited, and the done-when's own target: a
 * mid-session compaction lands the running average under it for the calls that follow, not because it is
 * a magic number.
 *
 * REVISIT FROM THE SAME MEASUREMENT THIS THRESHOLD'S OWN GUARD USES: move it down if a 120k-triggered
 * compaction still leaves the post-rollout average over 120k (context keeps growing after a mid-session
 * compact too, so one compaction per session may not be enough on the longest rows), and say so in the row
 * that moves it, with the reading that justified it.
 */
export const COMPACT_THRESHOLD_TOKENS = 120_000;

/**
 * THE WINDOW OF A SONNET SEAT: 1,000,000 tokens. Read from Claude Code's own status line on 2026-12-17 (`context_window_size` 1000k for Sonnet 5.5 on the liaison), where
 * {@link COMPACT_THRESHOLD_TOKENS} was set for a 200k window and compacted a Sonnet seat at 12% full, in front of the next spoken message. WOULD CHANGE ON: a Sonnet window
 * Claude Code reports as another size.
 */
export const SONNET_WINDOW_TOKENS = 1_000_000;

/** The cache read over which a seat on `model` is compacted: half a Sonnet window, and {@link COMPACT_THRESHOLD_TOKENS} for every other model, whose window is not known here. */
export function compactThresholdFor(model: string): number {
  return /sonnet/i.test(model) ? SONNET_WINDOW_TOKENS / 2 : COMPACT_THRESHOLD_TOKENS;
}
