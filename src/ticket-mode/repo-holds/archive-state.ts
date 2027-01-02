// @ts-check
/**
 * HEY-705: whether a repository the board cannot push to is archived, and what its hold says of that.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { ArchiveState } from "../../plugins/contracts/code-host/repository-access.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";

/**
 * Whether the refused repository is archived, and its open pull requests; undefined when it could not be asked, which a host without the read always is.
 *
 * @param context the pool
 * @param repository the `owner/name` the push was refused to
 */
export async function readArchiveOf(context: PoolContext, repository: string): Promise<ArchiveState | undefined> {
  const read = await attemptAsync(async () => await context.codeHost.readArchiveState?.(repository));
  if (read.ok) return read.value ?? undefined;
  log(`${repository}: whether it is archived could not be asked (${messageOf(read.error).split("\n", 1)[0]})`);
  return undefined;
}

/**
 * What the hold says of the repository being archived: the host's answer, or what the standing hold said when the host could not say. PURE.
 *
 * @param archive what the host said
 * @param standing the hold that stands now
 */
export function archivedOf(archive: ArchiveState | undefined, standing: RepositoryHold | undefined): RepositoryHold["archived"] {
  if (archive === undefined) return standing?.archived;
  return archive.archived ? { openPulls: archive.openPulls } : undefined;
}
