/**
 * Which reviewer seat a pull request has, and the repository, clone key, environment and checkout root that seat's reviewer is run with.
 */
import { listedOf } from "./herdr-reads.ts";
import { boardOf, gateOf } from "./port-context.ts";
import type { Context, Seat } from "./port-context.types.ts";
import type { PortRefusal } from "./review-start.types.ts";
import type { ClonedSeat, ClonedSeatOptions, PullAddress, RepositoryRootOverride } from "./seats.types.ts";

/**
 * The reviewer's seat for a pull request: `reviewer-<n>` in the primary, `reviewer-<key>-<n>` elsewhere, or a refusal naming why it has none. `context` is the port's, and `url` the pull request's url.
 */
export function seatOf(context: Context, url: string): Seat | PortRefusal {
  const pull = pullOf(url);
  if (pull === null) return { refusal: `no reviewer for ${url}: it is not a pull request url` };
  const key = repositoryKeyOf(context, pull.repository);
  const { attribution } = boardOf(context);
  if (key !== null) return { label: attribution.reviewerSeat({ repoKey: key, number: pull.number }), number: pull.number, key, pullRepository: pull.repository };
  const { config, identity } = gateOf(context);
  const cloned = clonedSeatOf(pull.repository, { owner: identity.REPO.split("/", 1)[0], clones: boardOf(context).clones, codes: config.homeProjectDeclaration().code, keys: cloneKeysOf(context) });
  if (cloned === null) return { refusal: `no reviewer for ${url}: ${pull.repository} is not a repository the project declares (\`code\` in .agent-org/project.json) and the host does not clone it (\`clones\` in host.json)` };
  if ("refusal" in cloned) return { refusal: `no reviewer for ${url}: ${cloned.refusal}` };
  return { label: attribution.reviewerSeat({ repoKey: cloned.key, number: pull.number }), number: pull.number, key: cloned.key, pullRepository: pull.repository, repository: pull.repository, clone: cloned.clone };
}

/** The pull request's repository (`owner/name`) and number, or null for a `url` that is none. */
export function pullOf(url: string): PullAddress | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]*)(?:[/?#].*)?$/.exec(url);
  return match === null ? null : { repository: match[1], number: Number(match[2]) };
}

/**
 * The seat key and checkout of a repository the host clones and the project does not declare (PURE). Its key is `keys`' for its clone's name (`cloneKeys`: made from the name, so a dotted name such as
 * `a11ign.github.io` has one, and distinct from every other clone's and every declared key); its owner must be `owner`, the primary's, since `clones` carries names only. Null for a repository that is
 * none of these. A clone named as a declared key is that declared repository's checkout (`clones` is by key), not a clone of a repository of that name, so it is refused. `repository` is the pull request's
 * repository, and `codes` the repositories the project declares (`code`).
 */
export function clonedSeatOf(repository: string, { owner, clones, codes, keys }: ClonedSeatOptions): ClonedSeat | PortRefusal | null {
  const [repositoryOwner, name] = repository.split("/", 2);
  const key = keys.get(name);
  if (repositoryOwner !== owner || key === undefined || !Object.hasOwn(clones, name)) return null;
  const clash = codes.find((code) => code.key === name);
  if (clash !== undefined) return { refusal: `the project declares \`${name}\` as the key of ${clash.repo}, so the host's clone \`${name}\` is that repository's checkout and not ${repository}'s` };
  return { key, clone: clones[name] };
}

/** The key of a repository the project declares: `""` for the primary's, `null` for one it does not declare. `context` is the port's, and `repository` the `owner/name` to key. */
function repositoryKeyOf(context: Context, repository: string): string | null {
  const { config, identity } = gateOf(context);
  if (repository === identity.REPO) return "";
  return config.homeProjectDeclaration().code.find((code) => code.repo === repository)?.key ?? null;
}

/** The reviewer key of each of the host's clones, by the clone's name: made from the name, and distinct from the project's declared keys (A11-259). `context` is the port's. */
function cloneKeysOf(context: Context): ReadonlyMap<string, string> {
  const { clones, attribution } = boardOf(context);
  return attribution.cloneKeys(clones, gateOf(context).config.homeProjectDeclaration().code.map((code) => code.key));
}

export async function listedPullUrls(context: Context): Promise<string[]> {
  return ((await listedOf(context)) ?? []).flatMap((agent) => {
    const instance = boardOf(context).attribution.reviewerInstance(agent.label);
    const repository = instance === null ? null : repositoryOfKey(context, instance.key);
    return instance === null || repository === null ? [] : `https://github.com/${repository}/pull/${instance.number}`;
  });
}

/** The repository a key names: the reverse of {@link repositoryKeyOf} and {@link clonedSeatOf}, and `null` for a key neither the project declares nor the host clones. The clone's name is the repository's real name. `context` is the port's, and `key` the reviewer key. */
function repositoryOfKey(context: Context, key: string): string | null {
  const { config, identity } = gateOf(context);
  if (key === "") return identity.REPO;
  const declared = config.homeProjectDeclaration().code.find((code) => code.key === key)?.repo;
  if (declared !== undefined) return declared;
  const cloned = [...cloneKeysOf(context)].find(([, cloneKey]) => cloneKey === key)?.[0];
  return cloned === undefined ? null : `${identity.REPO.split("/", 1)[0]}/${cloned}`;
}

/**
 * The environment a reviewer runs with, laid over the reviewer role's (`reviewerEnvironment`): its seat's repository, and the instance's name, which the verdict door writes its finished claim with
 * (A11-149). A door run without it writes no claim. `context` is the port's, and `seat` the seat.
 */
export function reviewerEnvironmentOf(context: Context, seat: Seat): Record<string, string> {
  return { ...repositoryEnvironmentOf(context, seat), ATOMAUT_INSTANCE: boardOf(context).instance };
}

/** The environment a cloned-only seat's reviewer runs with: the repository its verdict door posts to, which the declaration would otherwise name. Nothing for any other seat. `context` is the port's, and `seat` the seat. */
export function repositoryEnvironmentOf(context: Context, seat: Seat): Record<string, string> {
  const { host } = gateOf(context);
  return seat.repository === undefined ? {} : { GH_REPO: seat.repository, [host.HOST_CONFIG_ENV]: host.hostConfigPath() };
}

/** What a cloned-only seat's checkout is made in: its clone, which the gate would otherwise take from the declaration. Nothing for any other seat. `seat` is the seat. */
export function rootOf(seat: Seat): RepositoryRootOverride {
  return seat.clone === undefined ? {} : { repoRoot: seat.clone };
}
