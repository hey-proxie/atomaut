/**
 * The sweep's read of the stacked pull requests a repository settled, for the After-merge checks that watch for one (HEY-23): through the code host's optional `readStackSettles`, kept for {@link STACK_SETTLES_EVERY_MS} for each
 * repository, an unreadable answer too, so a repository is listed at most that often however many sweeps look. A read that fails is said, and is null: the check that watches it stays open, and is never read as "no stack".
 */
import type { CodeHost, StackSettle } from "../../plugins/contracts/code-host.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";

/** A repository's stacked pull request settles are read at most this often: the read lists its pull requests, which a sweep each minute should not. */
export const STACK_SETTLES_EVERY_MS = 5 * 60_000;

/** What was last read of a repository: when, from what time on, and what it answered (null: it could not be asked). */
export type KeptSettles = Readonly<{ at: number; since: number; settles: readonly StackSettle[] | null }>;

/** What a read needs: the code host, what was kept by repository, and the clock. */
export type StackReads = Readonly<{ codeHost: Pick<CodeHost, "readStackSettles">; kept: Map<string, KeptSettles>; now: () => number }>;

/**
 * The stacked pull requests of `repository` settled at or after `since`, from what was kept when that read reached back as far and is not older than {@link STACK_SETTLES_EVERY_MS}, else from the code host. Null when it cannot be asked.
 *
 * @param reads the code host, the memory of the reads and the clock
 * @param repository the repository, `owner/name`
 * @param since the earliest time a watch of it began, in epoch milliseconds
 */
export async function stackSettlesSaid(reads: StackReads, repository: string, since: number): Promise<readonly StackSettle[] | null> {
  const held = reads.kept.get(repository);
  if (held !== undefined && held.since <= since && reads.now() - held.at < STACK_SETTLES_EVERY_MS) return held.settles;
  const settles = await asked(reads.codeHost, repository, since);
  reads.kept.set(repository, { at: reads.now(), since, settles });
  return settles;
}

/**
 * One read of the code host, with why it gave nothing said: null when the host has no such read, could not answer, or threw.
 *
 * @param codeHost the host that is asked
 * @param repository the repository, `owner/name`
 * @param since the time to read from, in epoch milliseconds
 */
async function asked(codeHost: Pick<CodeHost, "readStackSettles">, repository: string, since: number): Promise<readonly StackSettle[] | null> {
  try {
    const settles = await codeHost.readStackSettles?.(repository, since);
    return answered(repository, settles);
  } catch (err) {
    log(`the stacked pull requests of ${repository} could not be read for the After-merge checks that watch them: ${messageOf(err)}`);
    return null;
  }
}

/**
 * What the code host answered, as the sweep keeps it: undefined (the host has no such read) and null (it could not answer) are said and kept as null.
 *
 * @param repository the repository, `owner/name`
 * @param settles what the host answered
 */
function answered(repository: string, settles: readonly StackSettle[] | null | undefined): readonly StackSettle[] | null {
  if (settles === undefined) log(`the code host cannot read the stacked pull requests of ${repository}, so the After-merge checks that watch them stay open`);
  if (settles === null) log(`the code host could not read the stacked pull requests of ${repository} for the After-merge checks that watch them`);
  return settles ?? null;
}
