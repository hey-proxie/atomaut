import { basename, isAbsolute, join, resolve } from "node:path";

import type { HostRepository, RepositoryOwner } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import { organisationsAmong } from "../../ticket-mode/worktree-ready/org-repos/organisation-answers.ts";
import type { Choice, Prompts } from "../prompts.types.ts";
import type { AddableHintContext, AskedPicks, ChooseAddableContext, ClashCandidate, ClashOf, CloneOfferContext, CloneResultContext, FolderPickContext, Held, HeldPickerContext, HeldRepository, HostStep, Others, PickedRepository, PickerContext, PickerDependencies, PlacedRepository, PlannedClone, Row, SplitRepositories } from "./onboard-repos.types.ts";
import { surroundingsOf } from "./onboard-surroundings.ts";
import type { Checkout, Surroundings } from "./onboard-surroundings.types.ts";

const KEPT = "kept: already in the host file";

const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const repositoryCount = (count: number): string => `${count} ${count === 1 ? "repository" : "repositories"}`;

/**
 * The host file's clones with their paths made absolute.
 * @param clones the host file's clones, each name with its path
 * @param surroundings the picker's reads, and the home folder that paths are written with
 */
const heldOf = (clones: Held, surroundings: Surroundings): Held => Object.fromEntries(Object.entries(clones).map(([name, path]) => [name, resolve(surroundings.expanded(path))]));

/**
 * The key the host file holds the checkout at `path` under, or undefined.
 * @param held the host file's clones, by name
 * @param path the checkout's path
 */
const keyAt = (held: Held, path: string): string | undefined => Object.entries(held).find(([, heldPath]) => heldPath === path)?.[0];

/**
 * Where the host file holds the repository of `checkout` under its name when that is not the checkout's own path, else undefined: the host file's path is kept (onboard's keep rule).
 * @param checkout a main checkout the scan found
 * @param checkout.repository the repository the checkout is of
 * @param checkout.path where the checkout is
 * @param held the host file's clones, by name
 */
const heldElsewhere = ({ repository, path }: Checkout, held: Held): string | undefined => (keyAt(held, path) === undefined ? held[repository.name] : undefined);

/**
 * The owner of `owner/name`.
 * @param fullName the repository's `owner/name`
 */
const ownerOf = (fullName: string): string => fullName.slice(0, fullName.indexOf("/"));

/** What is said when step 2 cannot list: what to run. With nothing found to go on with, it ends with {@link NAME_THEM_BY_PATH}. */
const UNREADABLE = "could not list your GitHub repositories (run `gh auth login` if you are not signed in)";
const NAME_THEM_BY_PATH = ", so name them by path";

/**
 * Picks the repositories a worker can choose from: the checkouts in the folder onboard runs in, then, if asked, more from the code host. `clones` is the host file's own, kept as it is.
 * Prints the summary before it returns, with a blank line either side to set it apart from the prompts above and the steps that follow. @returns the repositories picked, or null when none were found and the code host could not list any: the caller asks for paths instead
 * @param clones the host file's own clones, kept as they are
 * @param dependencies the picker's dependencies
 * @throws PromptCancelled when the person stops a prompt
 */
export async function pickRepositories(clones: Held, dependencies: PickerDependencies): Promise<PickedRepository[] | null> {
  const surroundings = surroundingsOf(dependencies);
  const held = heldOf(clones, surroundings);
  const scanned = surroundings.checkouts();
  const found = onePerRepository(scanned.found, held);
  const fromFolder = await pickFromFolder({ found, folderRead: scanned.folderRead, held, dependencies, surroundings });
  const rows = await withHostRows({ shown: found, picked: fromFolder, held, dependencies, surroundings });
  if (rows === null) return null;
  dependencies.out.note(`\n${summaryOf([...rows, ...keptRows(rows, held, surroundings)], surroundings)}\n`);
  return rows.flatMap(({ name, path, fullName, ok, picked }) => (ok && picked && fullName !== null ? { name, path, fullName } : [])).toSorted((a, b) => a.name.localeCompare(b.name));
}

/**
 * Asks whether the board may clone every other repository of the chosen ones' organisations by itself, default no. Nothing is asked, and the answer is no, when they have no other live repository or a list cannot be read.
 * @param clones the chosen repositories, each name with its path
 * @param dependencies the picker's dependencies
 * @throws PromptCancelled when the person stops the prompt
 */
export async function isOrganisationCloneWanted(clones: Held, dependencies: PickerDependencies): Promise<boolean> {
  const others = othersOf(clones, dependencies);
  if (others === null || others.count === 0) return false;
  const message = `Let the board clone every other repository of ${others.organisations.join(", ")} by itself? ${others.count} now, and new ones as they are made`;
  return dependencies.prompts.confirm({ message, initial: false });
}

/**
 * What {@link isOrganisationCloneWanted} asks about, for the repositories of `clones`, or null when a list cannot be read. A clone of no repository of the code host's counts for nothing.
 * @param clones the chosen repositories, each name with its path
 * @param dependencies the picker's dependencies, read through the surroundings
 */
function othersOf(clones: Held, dependencies: PickerDependencies): Others | null {
  const surroundings = surroundingsOf(dependencies);
  const chosen = Object.values(heldOf(clones, surroundings)).flatMap((path) => surroundings.repositoryOf(path)?.fullName ?? []);
  const organisations = organisationsAmong(chosen);
  const lists = organisations.map((login) => dependencies.repositories.readRepositories({ login, kind: "organisation" }));
  if (lists.includes(null)) return null;
  return { organisations, count: lists.flatMap((list) => (list === null ? [] : list)).filter(({ fullName }) => chosen.every((name) => !isSame(name, fullName))).length };
}

async function pickFromFolder({ found, folderRead, held, dependencies, surroundings }: FolderPickContext): Promise<Row[]> {
  if (found.length > 0) return foundRows(await pickFound(found, held, { dependencies, surroundings }), held);
  if (folderRead) dependencies.out.note(`No repositories from GitHub in ${surroundings.shown(dependencies.cwd)}`);
  return [];
}

/** Step 1's rows in `context`, with step 2's after them when nothing was found or the person asks for more; null when step 2 gives null. */
async function withHostRows(context: HostStep): Promise<readonly Row[] | null> {
  const { shown, picked, dependencies } = context;
  if (shown.length > 0 && !await dependencies.prompts.confirm({ message: "Add repositories not cloned here?", initial: false })) return picked;
  const added = await addFromHost(context);
  return added === null ? null : [...picked, ...added];
}

/**
 * The summary: a header, one line for each repository (a mark, the name the host file holds, the path and how it came to be), and the outcome.
 * @param rows the rows to list, in any order
 * @param surroundings what shows a path, with the home folder as `~`
 */
function summaryOf(rows: readonly Row[], surroundings: Pick<Surroundings, "shown">): string {
  const sorted = rows.toSorted((a, b) => a.name.localeCompare(b.name));
  const nameWidth = Math.max(0, ...sorted.map(({ name }) => name.length));
  const pathWidth = Math.max(0, ...sorted.map(({ path }) => surroundings.shown(path).length));
  const lines = sorted.map(({ ok, name, path, how }) => `  ${ok ? "✓" : "✗"} ${name.padEnd(nameWidth)}  ${surroundings.shown(path).padEnd(pathWidth)}  ${how}`);
  const going = sorted.filter(({ ok }) => ok).length;
  return ["Repositories", "", ...lines, "", `${going === 1 ? "1 repository goes" : `${going} repositories go`} into the host file.`].join("\n");
}

/**
 * The host file's own entries that no row speaks for: onboard never removes one, so the summary says each is kept.
 * @param rows the rows the summary already lists
 * @param held the host file's clones, by name
 * @param surroundings the picker's reads of the checkouts and their paths
 */
function keptRows(rows: readonly Row[], held: Held, surroundings: Surroundings): Row[] {
  return heldRepositories(held, surroundings).filter(({ key }) => rows.every(({ name }) => name !== key))
    .map(({ key, path, repository }): Row => ({ name: key, path, fullName: repository?.fullName ?? null, ok: true, how: KEPT, picked: false }));
}

/**
 * The held entries as repositories: by the checkout at their path, else by their key naming a repository the code host lists.
 * @param held the host file's clones, by name
 * @param surroundings the picker's reads of the checkouts and their paths
 */
function heldRepositories(held: Held, surroundings: Surroundings): HeldRepository[] {
  return Object.entries(held).map(([key, path]) => ({ key, path, repository: surroundings.repositoryOf(path) }));
}

/**
 * Step 1: what is checked out in the folder, pre-ticked.
 * @param found the main checkouts step 1 offers
 * @param held the host file's clones, by name
 * @param context the picker's dependencies and surroundings
 */
async function pickFound(found: readonly Checkout[], held: Held, context: PickerContext): Promise<Checkout[]> {
  const { dependencies, surroundings } = context;
  const hintOf = (checkout: Checkout): string => {
    const elsewhere = heldElsewhere(checkout, held);
    const where = elsewhere === undefined ? surroundings.shown(checkout.path) : `in the host file at ${surroundings.shown(elsewhere)}: kept there`;
    return `${checkout.repository.fullName}  ${where}`;
  };
  const choices: Choice<string>[] = found.map((checkout) => ({ value: checkout.repository.fullName, label: checkout.repository.name, hint: hintOf(checkout) }));
  const clashOf = (picked: readonly string[]) => sharedName(found.filter(({ repository }) => picked.includes(repository.fullName)).map(({ repository }) => repository));
  const picked = await pickWithoutClash({ message: `Found ${repositoryCount(found.length)} in ${surroundings.shown(dependencies.cwd)}`, choices, ticked: choices.map(({ value }) => value), filter: false, required: false }, clashOf, dependencies);
  return found.filter(({ repository }) => picked.includes(repository.fullName));
}

/**
 * Asks `question` again, with the person's ticks kept, until `clashOf` finds nothing wrong with the answer. The host file names a repository once, so two ticked repositories with one name are asked again.
 * @param question the prompt to ask, with its choices
 * @param clashOf finds what is wrong with the picks, as a sentence, or null when nothing is
 * @param dependencies the picker's dependencies
 */
async function pickWithoutClash(question: Parameters<Prompts["pickMany"]>[0], clashOf: ClashOf, dependencies: PickerDependencies): Promise<string[]> {
  let answer = await askNotingClash(question, clashOf, dependencies);
  while (answer.clash !== null) answer = await askNotingClash({ ...question, ticked: answer.picked }, clashOf, dependencies);
  return answer.picked;
}

async function askNotingClash(question: Parameters<Prompts["pickMany"]>[0], clashOf: ClashOf, dependencies: PickerDependencies): Promise<AskedPicks> {
  const picked = await dependencies.prompts.pickMany(question);
  const clash = clashOf(picked);
  if (clash !== null) dependencies.out.note(clash);
  return { picked, clash };
}

/** The first two repositories in `picked` that share a name, as a sentence, or null. */
function sharedName(picked: readonly ClashCandidate[]): string | null {
  for (const [at, one] of picked.entries()) {
    const other = picked.slice(at + 1).find((candidate) => candidate.name === one.name && !isSame(candidate.fullName, one.fullName));
    if (other !== undefined) return `${one.fullName} and ${other.fullName} are both named ${one.name}, and the host file names a repository once: pick one`;
  }
  return null;
}

/**
 * The checkout rows of step 1: each ticked checkout, under the name the host file holds it by (its path's key, else the code host's name), at the path the host file holds it at.
 * @param ticked the checkouts the person ticked
 * @param held the host file's clones, by name
 */
function foundRows(ticked: readonly Checkout[], held: Held): Row[] {
  return ticked.map((checkout): Row => {
    const { repository, path } = checkout;
    const elsewhere = heldElsewhere(checkout, held);
    if (elsewhere !== undefined) return { name: repository.name, path: elsewhere, fullName: repository.fullName, ok: true, how: KEPT, picked: true };
    return { name: keyAt(held, path) ?? repository.name, path, fullName: repository.fullName, ok: true, how: "found", picked: true };
  });
}

/**
 * One checkout for each repository found: when several are of one repository, the host file's path wins (onboard's keep rule), then the folder that has the repository's name, then the first in path order.
 * @param found the main checkouts the scan found
 * @param held the host file's clones, by name
 * @returns the checkouts by name, case-insensitively
 */
function onePerRepository(found: readonly Checkout[], held: Held): Checkout[] {
  const byRepository = new Map<string, Checkout[]>();
  for (const checkout of found) byRepository.set(checkout.repository.fullName.toLowerCase(), [...(byRepository.get(checkout.repository.fullName.toLowerCase()) ?? []), checkout]);
  const chosen = byRepository.values().map((checkouts) => {
    const sorted = checkouts.toSorted((a, b) => a.path.localeCompare(b.path));
    return sorted.find(({ path }) => keyAt(held, path) !== undefined) ?? sorted.find(({ path, repository }) => basename(path) === repository.name) ?? sorted[0];
  }).toArray();
  return chosen.toSorted((a, b) => a.repository.name.localeCompare(b.repository.name) || a.repository.fullName.localeCompare(b.repository.fullName));
}

/**
 * Step 2 as a whole: the rows it adds (none when the code host cannot list and step 1 found something to go on with), or null when it cannot list and nothing was found, so the caller asks for paths.
 * @param context step 2's start: the checkouts step 1 showed, the rows it picked, the held clones, and the dependencies and surroundings
 */
async function addFromHost(context: HostStep): Promise<Row[] | null> {
  const { shown, held, dependencies, surroundings } = context;
  const listed = await pickListed(context);
  if (listed !== null) return rowsOfListed(listed, { held, dependencies, surroundings });
  if (shown.length > 0) {
    dependencies.out.note(UNREADABLE);
    return [];
  }
  dependencies.out.note(`${UNREADABLE}${NAME_THEM_BY_PATH}`);
  return null;
}

/**
 * The rows of the repositories step 2 ticked: one the host file holds is kept, one with a checkout is found, and the rest are offered for cloning, with the command shown. A repository the host file already holds keeps the path it has, whatever is ticked, and is never removed: onboard writes only the keys that are absent.
 * @param listed the repositories step 2 ticked
 * @param context the held clones, the picker's dependencies and its surroundings
 */
async function rowsOfListed(listed: readonly HostRepository[], context: HeldPickerContext): Promise<Row[]> {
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
 * The key the host file holds `repository` under: the entry whose checkout is of it, else the entry named as it is.
 * @param repository the code host's repository
 * @param heldRepos the host file's clones as repositories
 */
function heldKeyOf(repository: HostRepository, heldRepos: readonly HeldRepository[]): string | undefined {
  return heldRepos.find((entry) => entry.repository !== null && isSame(entry.repository.fullName, repository.fullName))?.key ?? heldRepos.find((entry) => entry.key === repository.name && entry.repository === null)?.key;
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

/**
 * Step 2: the listed repositories the person ticks, other than those step 1 showed.
 * @param context step 2's start: the checkouts step 1 showed, the rows it picked, the held clones, and the dependencies and surroundings
 * @returns the repositories ticked, or null when the code host could not list them
 */
async function pickListed(context: HostStep): Promise<HostRepository[] | null> {
  const { picked, held, dependencies, surroundings } = context;
  const heldRepos = heldRepositories(held, surroundings);
  const interesting = [...picked.flatMap(({ fullName }) => (fullName === null ? [] : ownerOf(fullName))), ...heldRepos.flatMap(({ repository }) => (repository === null ? [] : ownerOf(repository.fullName)))];
  const options = await optionsToAdd(interesting, context);
  if (options === null) return null;
  if (options.length === 0) {
    dependencies.out.note("There are no other repositories to add.");
    return [];
  }
  return chooseAddable(options, { picked, held, heldRepos, dependencies, surroundings });
}

async function optionsToAdd(interesting: readonly string[], { shown, dependencies }: HostStep): Promise<HostRepository[] | null> {
  const listed = await listedRepositories(interesting, dependencies);
  if (listed === null) return null;
  return listed.filter((repository) => shown.every((checkout) => !isSame(checkout.repository.fullName, repository.fullName)));
}

async function listedRepositories(interesting: readonly string[], dependencies: PickerDependencies): Promise<HostRepository[] | null> {
  const owners = await pickOwners(interesting, dependencies);
  return owners === null ? null : repositoriesOf(owners, dependencies);
}

async function chooseAddable(options: readonly HostRepository[], context: ChooseAddableContext): Promise<HostRepository[]> {
  const { picked, held, heldRepos, dependencies, surroundings } = context;
  const choices: Choice<string>[] = options.map((repository) => ({ value: repository.fullName, label: repository.fullName, hint: addableHint({ repository, held, heldRepos, surroundings }) }));
  const ticked = options.filter((repository) => heldKeyOf(repository, heldRepos) !== undefined).map(({ fullName }) => fullName);
  const chosen = await pickWithoutClash({ message: "Repositories to add (type to filter)", choices, ticked, filter: true, required: false }, addableClashOf(options, picked, heldRepos), dependencies);
  return options.filter(({ fullName }) => chosen.includes(fullName));
}

function addableHint({ repository, held, heldRepos, surroundings }: AddableHintContext): string {
  const key = heldKeyOf(repository, heldRepos);
  return key === undefined ? "not cloned" : `in the host file ${surroundings.shown(held[key])}`;
}

function addableClashOf(options: readonly HostRepository[], picked: HostStep["picked"], heldRepos: readonly HeldRepository[]): ClashOf {
  return (chosen) => {
    const repositories = options.filter(({ fullName }) => chosen.includes(fullName));
    return sharedName([...picked.flatMap(({ fullName, name }) => (fullName === null ? [] : { name, fullName })), ...repositories]) ?? heldClash(repositories, heldRepos);
  };
}

/**
 * A sentence when a repository's name is already held for another repository, or null.
 * @param repositories the repositories the person ticked
 * @param heldRepos the host file's clones as repositories
 */
function heldClash(repositories: readonly HostRepository[], heldRepos: readonly HeldRepository[]): string | null {
  const holders = heldRepos.flatMap(({ key, repository }) => (repository === null ? [] : { key, fullName: repository.fullName }));
  for (const repository of repositories) {
    const holder = holders.find(({ key, fullName }) => key === repository.name && !isSame(fullName, repository.fullName));
    if (holder !== undefined) return `${repository.fullName} and ${holder.fullName} (in the host file) are both named ${repository.name}, and the host file names a repository once: pick one`;
  }
  return null;
}

/**
 * Step 2, the owners: the account and its organisations, with the owners of what is already picked or held ticked.
 * @param interesting the owners of what is already picked or held
 * @param dependencies the picker's dependencies
 * @returns the owners ticked, or null when the code host cannot list them
 */
async function pickOwners(interesting: readonly string[], dependencies: PickerDependencies): Promise<RepositoryOwner[] | null> {
  const owners = dependencies.repositories.readOwners();
  if (owners === null) return null;
  const choices: Choice<string>[] = owners.map(({ login, kind }) => ({ value: login, label: kind === "account" ? `${login} (your account)` : login }));
  const ticked = owners.filter(({ login }) => interesting.some((owner) => isSame(owner, login))).map(({ login }) => login);
  const picked = await dependencies.prompts.pickMany({ message: "Organisations to add repositories from", choices, ticked, filter: false, required: true });
  return owners.filter(({ login }) => picked.includes(login));
}

/**
 * The repositories of `owners`, each once, by `owner/name`. A list the code host cannot give is said and left out.
 * @param owners the owners whose repositories to list
 * @param dependencies the picker's dependencies
 * @returns null when none could be given
 */
function repositoriesOf(owners: readonly RepositoryOwner[], dependencies: PickerDependencies): HostRepository[] | null {
  const lists = owners.map((owner) => ({ owner, repositories: dependencies.repositories.readRepositories(owner) }));
  for (const { owner, repositories } of lists) if (repositories === null) dependencies.out.note(`could not list ${owner.login}'s repositories`);
  if (lists.every(({ repositories }) => repositories === null)) return null;
  const byName = new Map<string, HostRepository>();
  const listed = lists.flatMap(({ repositories }) => (repositories === null ? [] : repositories));
  for (const repository of listed) byName.set(repository.fullName.toLowerCase(), repository);
  return byName.values().toArray().toSorted((a, b) => a.name.localeCompare(b.name) || a.fullName.localeCompare(b.fullName));
}
