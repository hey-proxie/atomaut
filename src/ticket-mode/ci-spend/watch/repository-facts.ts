// @ts-check
/** What the code host says of a run's repositories: each one's `owner/name`, and whether it is private. */
import { attemptAsync } from "../../../lib/attempt.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { RepositoryNames } from "./repository-facts.types.ts";

/** The `owner/name` of each clone the board has resolved, by pool: a clone's remote does not change under a run. */
const resolved = new WeakMap<PoolContext, Map<string, string>>();

/** Whether each repository (`owner/name`) is private, by pool: only an answer the code host gave is kept, so one it could not give is asked again. */
const privacy = new WeakMap<PoolContext, Map<string, boolean>>();

/**
 * Whether every repository the run of `entry` works in is public, as the code host of `context` says. One it cannot say of is taken as private, whose minutes are billed.
 * @param context the pool whose code host is asked
 */
export async function isPublicOnly(context: PoolContext, entry: Entry): Promise<boolean> {
  const repos = entry.repos ?? [];
  for (const repository_ of repos) {
    const repository = await fullNameOf(context, repository_);
    if (repository === null || await isPrivate(context, repository)) return false;
  }
  return true;
}

/**
 * Whether `repository` (`owner/name`) is private, as `context`'s code host says: true too for a code host that reads no merge flow (contract 1.27), could not say, or threw.
 * @param context the pool whose code host is asked
 */
async function isPrivate(context: PoolContext, repository: string): Promise<boolean> {
  const known = privacy.get(context) ?? new Map<string, boolean>();
  privacy.set(context, known);
  const held = known.get(repository);
  if (held !== undefined) return held;
  const read = await attemptAsync(() => context.codeHost.readMergeFlow?.(repository));
  const answer: unknown = read.ok ? read.value?.private : undefined;
  if (typeof answer !== "boolean") return true;
  known.set(repository, answer);
  return answer;
}

/**
 * The repository (`owner/name`) a clone's `origin` names on the code host, or null when it cannot be read or names another host's. A clone with no `origin` is one the code host cannot be asked about, so the caller says it.
 * @param context the pool whose clones and code host are used
 * @param repository the clone's name in the settings, or a repository already named as `owner/name`
 */
export async function fullNameOf(context: PoolContext, repository: string): Promise<string | null> {
  if (repository.includes("/")) return repository;
  const known = knownNamesOf(context);
  const held = known.get(repository);
  if (held !== undefined) return held;
  const clone = context.settings.clones[repository];
  const repositories = context.codeHost.repositories;
  if (clone === undefined || repositories === undefined) return null;
  const fullName = await fullNameAtClone(context, { repositories, clone });
  if (fullName !== null) known.set(repository, fullName);
  return fullName;
}

function knownNamesOf(context: PoolContext): Map<string, string> {
  const known = resolved.get(context) ?? new Map<string, string>();
  resolved.set(context, known);
  return known;
}

async function fullNameAtClone(context: PoolContext, { repositories, clone }: RepositoryNames): Promise<string | null> {
  try {
    const origin = await context.git(clone, ["remote", "get-url", "origin"]);
    return repositories.repositoryOfRemote(origin.trim())?.fullName ?? null;
  } catch (error) {
    void error;
    return null;
  }
}
