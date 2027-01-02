// @ts-check
/**
 * HEY-705: whether a repository the board cannot push to is archived, and what its hold says of that.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { ArchiveHeard } from "./push-access.types.ts";

/**
 * Whether the refused repository is archived, and its open pull requests; `"unanswered"` when a host that has the read could not say, which the log says, and `"unsupported"` for a host without it.
 *
 * @param context the pool
 * @param repository the `owner/name` the push was refused to
 */
export async function readArchiveOf(context: PoolContext, repository: string): Promise<ArchiveHeard> {
  if (context.codeHost.readArchiveState === undefined) return "unsupported";
  const read = await attemptAsync(async () => await context.codeHost.readArchiveState?.(repository));
  if (read.ok && read.value) return read.value;
  const why = read.ok ? "" : ` (${messageOf(read.error).split("\n", 1)[0]})`;
  log(`${repository}: whether it is archived could not be asked${why}, so no ticket is moved for it until it can be`);
  return "unanswered";
}

/**
 * What the hold says of the repository being archived: the host's answer, or what the standing hold said when the host could not say. PURE.
 *
 * @param archive what the host said
 * @param standing the hold that stands now
 */
export function archivedOf(archive: ArchiveHeard | undefined, standing: RepositoryHold | undefined): RepositoryHold["archived"] {
  if (typeof archive !== "object") return standing?.archived;
  return archive.archived ? { openPulls: archive.openPulls } : undefined;
}
