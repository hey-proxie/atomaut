/**
 * HEY-705: whether a repository is archived, and how many pull requests are open in it (contract 5.23), in one GraphQL call.
 *
 * GitHub refuses a push to an archived repository with words the push check reads as any other refusal. Null is "could not ask": a refused or failed call, and an answer that lacks either field, are never "not archived".
 */
import type { ArchiveState } from "../../../src/plugins/contracts/code-host/repository-access.types.ts";
import type { AsyncGh } from "../index.types.ts";
import type { ArchiveAnswer } from "./archive-state.types.ts";

const QUERY = "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { isArchived pullRequests(states: OPEN) { totalCount } } }";

/**
 * What GitHub says of `repository`, or null when it could not be asked.
 * @param repository the `owner/name` asked about
 * @param gh the plugin's `gh`
 */
export async function readArchiveState(repository: string, gh: AsyncGh): Promise<ArchiveState | null> {
  try {
    const printed = await gh(archiveStateArguments(repository));
    return stateOf(JSON.parse(printed) as ArchiveAnswer | null);
  } catch {
    return null;
  }
}

/**
 * The `gh` arguments of the read.
 * @param repository the `owner/name` asked about
 */
export function archiveStateArguments(repository: string): string[] {
  const slash = repository.indexOf("/");
  const [owner, name] = [repository.slice(0, slash), repository.slice(slash + 1)];
  return ["api", "graphql", "-f", `query=${QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`];
}

/** The state `answer` holds, or null when it lacks either field. PURE. */
function stateOf(answer: ArchiveAnswer | null): ArchiveState | null {
  const { isArchived, pullRequests } = answer?.data?.repository ?? {};
  const openPulls = pullRequests?.totalCount;
  return typeof isArchived === "boolean" && typeof openPulls === "number" ? { archived: isArchived, openPulls } : null;
}
