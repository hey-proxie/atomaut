/**
 * The sweep's read of the stacked pull requests a repository settled, for the After-merge checks that watch for one (HEY-23): through the code host's optional `readStackSettles`, kept for {@link STACK_SETTLES_EVERY_MS} for each
 * repository, an unreadable answer too, so a repository is listed at most that often however many sweeps look. A read that fails is said, and is null: the check that watches it stays open, and is never read as "no stack".
 */
import type { CodeHost, StackSettle } from "../../plugins/contracts/code-host.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { StackReads } from "./stack-settles-read.types.ts";

/** A repository's stacked pull request settles are read at most this often: the read lists its pull requests, which a sweep each minute should not. */
export const STACK_SETTLES_EVERY_MS = 5 * 60_000;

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
  const read = codeHost.readStackSettles;
  try {
    return read === undefined ? sayAbsent(repository) : sayUnanswered(repository, await read.call(codeHost, repository, since));
  } catch (error) {
    log(`the stacked pull requests of ${repository} could not be read for the After-merge checks that watch them: ${messageOf(error)}`);
    return null;
  }
}

/**
 * Said when the host has no such read: the After-merge checks that watch the repository's stacked pull requests stay open.
 * @param repository the repository, `owner/name`
 */
function sayAbsent(repository: string): null {
  log(`the code host cannot read the stacked pull requests of ${repository}, so the After-merge checks that watch them stay open`);
  return null;
}

/**
 * What the host answered: null (it could not answer) is said, and kept as null.
 * @param repository the repository, `owner/name`
 * @param settles what the host answered
 */
function sayUnanswered(repository: string, settles: readonly StackSettle[] | null): readonly StackSettle[] | null {
  if (settles === null) log(`the code host could not read the stacked pull requests of ${repository} for the After-merge checks that watch them`);
  return settles;
}
