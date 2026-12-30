/** The repositories step 2 ticked become rows: held ones kept, checkouts found, and the rest offered for cloning. */
import { isAbsolute, join, resolve } from "node:path";

import type { HostRepository } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Choice } from "../../prompts/prompts.types.ts";
import type { Held, HeldRepository, PickerContext, PickerDependencies, Row } from "../onboard-repos.types.ts";
import { heldKeyOf, heldRepositories, KEPT } from "./held-repositories.ts";
import type { CloneOfferContext, CloneResultContext, HeldPickerContext, PlacedRepository, PlannedClone, SplitRepositories } from "./listed-rows.types.ts";
import { isSame, repositoryCount } from "./repository-words.ts";

/**
 * The rows of the repositories step 2 ticked: one the host file holds is kept, one with a checkout is found, and the rest are offered for cloning, with the command shown. A repository the host file already holds keeps the path it has, whatever is ticked, and is never removed: onboard writes only the keys that are absent.
 * @param listed the repositories step 2 ticked
 * @param context the held clones, the picker's dependencies and its surroundings
 */
export async function rowsOfListed(listed: readonly HostRepository[], context: HeldPickerContext): Promise<Row[]> {
  const { held, dependencies, surroundings } = context;
  const { rows, wanted } = splitHeldRepositories(listed, held, heldRepositories(held, surroundings));
  if (wanted.length === 0) return rows;
  const folder = await askCloneFolder({ dependencies, surroundings });
  const places = wanted.map((repository) => ({ repository, ...placeFor(repository, folder, { surroundings, dependencies }) }));
  rows.push(...places.flatMap(({ existing }) => (existing === null ? [] : existing)));
  return [...rows, ...(await cloneOffered(places.filter(({ existing }) => existing === null), { folder, dependencies, surroundings }))];
}

function splitHeldRepositories(listed: readonly HostRepository[], held: Held, heldRepos: readonly HeldRepository[]): SplitRepositories {
  const rows: Row[] = [];
  const wanted: HostRepository[] = [];
  for (const repository of listed) {
    const key = heldKeyOf(repository, heldRepos);
    if (key === undefined) wanted.push(repository);
    else rows.push({ name: key, path: held[key], fullName: repository.fullName, ok: true, how: KEPT, picked: true });
  }
  return { rows, wanted };
}

/**
 * Offers each clone by the repository's name and where it goes, all ticked, and runs those left ticked, saying each in one line. A clone that fails is a row with the host's reason; one declined is left out.
 * @param offered the repositories to offer, each with the path it goes to
 * @param context the clone folder, the picker's dependencies and its surroundings
 */
async function cloneOffered(offered: readonly PlannedClone[], context: CloneOfferContext): Promise<Row[]> {
  const { folder, dependencies, surroundings } = context;
  if (offered.length === 0) return [];
  for (const { repository, path } of offered) dependencies.out.detail(dependencies.repositories.cloneCommand(repository.fullName, surroundings.shown(path)));
  const choices: Choice<string>[] = offered.map(({ repository, path }) => ({ value: repository.fullName, label: repository.fullName, hint: surroundings.shown(path) }));
  const message = `Clone ${repositoryCount(offered.length)} into ${surroundings.shown(folder)}?`;
  const ticked = await dependencies.prompts.pickMany({ message, choices, ticked: choices.map(({ value }) => value), filter: false, required: false });
  return offered.map((place) => cloneIfTicked(place, { ticked, dependencies, surroundings }));
}

function cloneIfTicked({ repository, path }: PlannedClone, context: CloneResultContext): Row {
  const { ticked, dependencies, surroundings } = context;
  const row = { name: repository.name, path, fullName: repository.fullName, picked: true };
  if (!ticked.includes(repository.fullName)) return { ...row, ok: false, how: "not cloned" };
  const refusal = dependencies.repositories.cloneRepository(repository.fullName, path);
  if (refusal === null) dependencies.out.done(`${repository.fullName}  ${surroundings.shown(path)}`);
  else dependencies.out.failed(`${repository.fullName}  ${surroundings.shown(path)}`, refusal);
  return refusal === null ? { ...row, ok: true, how: "cloned" } : { ...row, ok: false, how: `not cloned: ${refusal}` };
}

/**
 * The folder the clones go into: asked once, starting as the folder onboard runs in, asked again for a path that is not absolute.
 * @param context the picker's dependencies and surroundings
 */
async function askCloneFolder(context: PickerContext): Promise<string> {
  let answer = await askFolderOnce(context);
  while (!isAbsolute(answer)) {
    context.dependencies.out.note(`${answer} is not an absolute path: give one that starts with / or ~/`);
    answer = await askFolderOnce(context);
  }
  return resolve(answer);
}

async function askFolderOnce({ dependencies, surroundings }: PickerContext): Promise<string> {
  const reply = await dependencies.prompts.text({ message: "Clone into", initial: surroundings.shown(dependencies.cwd) });
  return surroundings.expanded(reply.trim());
}

/**
 * Where to clone `repository`, and what is already there: a checkout of it is used as it is, anything else is not cloned over. A path is cloned into only when it is missing or empty, since `git clone` takes an empty directory as its destination. A new repository is named as the code host names it, since `repositoryOfProject` matches a Linear project's repository by that name.
 * @param repository the code host's repository to place
 * @param folder the folder the clones go into
 * @param context the picker's surroundings and dependencies
 */
function placeFor(repository: HostRepository, folder: string, context: PickerContext): PlacedRepository {
  const { surroundings, dependencies } = context;
  const path = join(folder, repository.name);
  if (!dependencies.exists(path) || isEmptyDirectory(path, dependencies)) return { path, existing: null };
  const there = surroundings.repositoryOf(path);
  const found: Row | null = there !== null && isSame(there.fullName, repository.fullName) ? { name: repository.name, path, fullName: repository.fullName, ok: true, how: "found", picked: true } : null;
  return { path, existing: found ?? { name: repository.name, path, fullName: repository.fullName, ok: false, how: `not cloned: ${surroundings.shown(path)} exists and is not a checkout of ${repository.fullName}`, picked: true } };
}

/**
 * Whether `path` is a directory with nothing in it. A directory that cannot be read is not called empty.
 * @param path the path to look at
 * @param dependencies the picker's dependencies, which read the disk
 */
function isEmptyDirectory(path: string, dependencies: PickerDependencies): boolean {
  try {
    return dependencies.isDirectory(path) && dependencies.listDir(path).length === 0;
  } catch (error) {
    void error;
    return false;
  }
}
