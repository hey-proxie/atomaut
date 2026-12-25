/**
 * One reviewer start the pool made (A11-519): its `url@head`, when (epoch ms), and whether it was a restart. A FALSE "THE REVIEWER ENDED" STARTS A SECOND REVIEWER AT THE SAME HEAD, and spends a whole review's tokens again for a
 * verdict that was already coming; on 2026-12-05 about ten such restarts in three hours were found only by reading the log. So the pool records each start it makes (`ReviewerMemory.starts`), marking a restart: a fresh reviewer
 * for a head whose reviewer ended with no verdict (A11-459), or the retry of a head the pool gave up on (A11-485). A first review and a re-review (A11-156) are not restarts. The figures are worked out here, PURE, and
 * `health-flags.ts` flags their rate (`RESTART_RATE_WARN`).
 */
export type ReviewerStart = Readonly<{ key: string; at: number; restart: boolean }>;

/** One head and how many of the starts over the last hour were restarts of it. */
export type HeadRestarts = Readonly<{ key: string; restarts: number }>;

/** The reviewer figures over the last hour: the starts, how many were restarts, and the heads restarted, most restarts first. */
export type ReviewerFigures = Readonly<{ starts: number; restarts: number; heads: readonly HeadRestarts[] }>;
