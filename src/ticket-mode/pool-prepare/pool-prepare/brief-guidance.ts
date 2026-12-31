// @ts-check
/**
 * The project guidance a planning, building or review brief carries.
 */
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { guidanceFor } from "../../guidance/guidance-text.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";

/**
 * The guidance of `repos` for work on `tickets`, read as the brief is written; empty for repositories with no `.atomaut/`. A file that is left out is said on the board's log.
 * @param context the pool
 * @param context.settings the host's settings, which name its clones
 * @param context.now the clock, for the day a decision is judged on
 * @param repos the repositories the work is planned for or in
 * @param tickets the tickets the work is for, whose labels scope a decision
 */
export function briefGuidance({ settings, now }: PoolContext, repos: readonly (string | null)[], tickets: readonly (Ticket | undefined)[]): Promise<string> {
  return guidanceFor({ clones: settings.clones, repos, labels: tickets.flatMap((ticket) => (ticket?.labels ?? []).map(({ name }) => name)),
    today: new Date(now()).toISOString().slice(0, 10), log: (line) => process.stderr.write(`ticket:serve: ${line}\n`) });
}
