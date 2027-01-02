// @ts-check
/**
 * CHECK AND REPAIR THE REPOSITORY CLONES.
 */

import { isAbsolute } from "node:path";

import { isUnreadable } from "../../../lib/unreadable.ts";
import type { Unreadable } from "../../../lib/unreadable.types.ts";
import type { CurrentName } from "../../../plugins/contracts/code-host/repository-access.types.ts";
import type { Repair } from "../../../plugins/manifest/doctor.types.ts";
import { cloneOfDeclared, cloneOfRepository, repositoryOfClone, repositoryOfRemoteUrl } from "../../../project/declared-clone.ts";
import type { DeclaredRepository } from "../../../project/declared-clone.types.ts";
import { reviewerInstance } from "../../../review/review-attribution/reviewer-instance.ts";
import { reviewerSeat } from "../../../review/review-attribution/seat-names.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import { isRateLimited } from "../../../ticket-mode/worktree-ready/org-repos/organisation-answers.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import type { RepairSeams } from "../doctor-repair.types.ts";
import { messageOf } from "../doctor-repair/repair-makers.ts";
import { failed, ok, rateLimitedRow, warned, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { CloneCheckInput, CloneListing, CloneListingReader, DeclaredClones, DeclaredOrWhy, MissingClone } from "./clone-rows.types.ts";

/**
 * The repair of a declared repository with no clone (A11-500): cloned beside the others and recorded in `clones`, as the board clones one a plan names when it may. A clone the code host refuses is the account's to grant, so that
 * failure says it is left for a person (`access`); any other failure (a timeout, a folder taken) is said as it is.
 */
/** What git says when the code host refuses the account a clone: not found (a private repository it cannot see), denied, or an authentication failure. */
const REFUSED_BY_HOST = /not found|denied|permission|authentication|could not read username|\b40[13]\b/i;

/**
 * One row for the live repositories of the organisation this machine has no clone of (A11-355). With `tickets.cloneOrganisation` off it is green and says how many, which is by choice. On, it is a warning, not a failure: the board clones each
 * one itself, on its own sweep and the moment a plan or a worker names it. A list the code host would not give is said too, and a row that finds none missing is green.
 * @param settings The host file's ticket settings, or null when there are none.
 * @param dependencies The doctor's dependencies, with the listing of the organisation's repositories.
 */
export function organisationCloneCheck(settings: TicketSettings | null, dependencies: DoctorDependencies): Check[] {
  const list = dependencies.unclonedRepositories?.bind(dependencies);
  if (settings === null || list === undefined) return [];
  const name = "organisation clones";
  const reading = listingOf(() => list(settings.clones));
  if ("unreadable" in reading) return [unreadableListingRow(name, reading.unreadable)];
  if (reading.uncloned.length === 0) return [ok(name, "every live repository of the organisation has a clone")];
  return [settings.cloneOrganisation === true ? clonesToComeRow(name, reading.uncloned) : ok(name, `${countOf(reading.uncloned)} no clone, by choice: the board clones only the repositories a person picked (\`tickets.cloneOrganisation\` is off)`)];
}

/** "3 live repositories of the organisation have", for the repositories `uncloned`. */
const countOf = (uncloned: readonly string[]): string => `${uncloned.length} live ${uncloned.length === 1 ? "repository" : "repositories"} of the organisation ${uncloned.length === 1 ? "has" : "have"}`;

/**
 * The warning row for repositories the board is still to clone.
 * @param name the row's name
 * @param uncloned the repositories with no clone
 */
function clonesToComeRow(name: string, uncloned: readonly string[]): Check {
  return warned(name, `${countOf(uncloned)} no clone: ${uncloned.join(", ")}`, "the board clones each one on its next sweep (every few minutes), and the moment a plan or a worker names it");
}

/**
 * The warning row for a listing the code host would not give. The listing runs as the code host's account: a refusal is its login's to mend (A11-500), but for a rate limit, which passes by itself (HEY-75).
 * @param name The row's name.
 * @param unreadable Why the listing could not be read.
 */
function unreadableListingRow(name: string, unreadable: string): Check {
  if (isRateLimited(unreadable)) return rateLimitedRow(name, unreadable);
  return withRepair(warned(name, `could not check: ${unreadable}`, "run `gh auth status`, and check the code host plugin in the host file"),
    { item: "access", says: "run `gh auth status`, and mend the code host account's login" });
}

/** What `list` answers, or an unreadable listing that says why it threw. */
function listingOf(list: CloneListingReader): CloneListing {
  try {
    return list();
  } catch (error) {
    return { unreadable: messageOf(error) };
  }
}

/**
 * One FAIL row for each `clones` entry whose key is no repository (A11-360): not a declared repository's key or name, and its git remote names none. Such an alias is read as a repository name by whatever lists the clone's
 * pull requests, and a name that is no repository is a listing that always fails. A host whose declaration cannot be read is told by {@link repositoryCloneChecks}, so it has none here.
 * @param settings The host file's ticket settings, or null when there are none.
 * @param dependencies The doctor's dependencies, with the declared repositories and the clones' remotes.
 */
export async function cloneKeyChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Promise<Check[]> {
  if (settings === null || dependencies.cloneRemotes === undefined) return [];
  const read = await declaredOrWhy(dependencies);
  if ("why" in read || read.code === null) return [];
  const { code } = read;
  const cloneRemote = await dependencies.cloneRemotes(settings.clones);
  return Object.entries(settings.clones).filter(([key, path]) => repositoryOfClone(key, path, { code, remote: cloneRemote }) === undefined).map(([key, path]) =>
    failed(`clone ${key}`, `\`${key}\` in \`clones\` is no repository: it is no declared key or name, and the origin of ${path} names none`, `remove \`${key}\` from \`clones\` in the host file, or list the clone under its repository's name`));
}

/**
 * A warning for each repository the project declares that a clone under its key or name is no longer the checkout of: the clone's origin names another, as after a rename (HEY-706). The board reviews the origin's
 * repository, and the declaration is a person's to change.
 * @param settings The host file's ticket settings, or null when there are none.
 * @param dependencies The doctor's dependencies, with the declared repositories and the clones' remotes.
 */
export async function staleDeclarationChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Promise<Check[]> {
  if (settings === null || dependencies.cloneRemotes === undefined) return [];
  const read = await declaredOrWhy(dependencies);
  if ("why" in read || read.code === null) return [];
  const clones = { remote: await dependencies.cloneRemotes(settings.clones), code: read.code };
  return new Map(Object.entries(settings.clones).flatMap((clone) => staleDeclarationOf(clone, clones))).values().toArray();
}

/** The warning for the clone `key` names at `path`, beside the repository declared under an old name, or nothing: `remote` reads the clone's origin and `code` is what the project declares. */
function staleDeclarationOf([key, path]: [string, string], { remote, code }: DeclaredClones): [string, Check][] {
  const named = repositoryOfRemoteUrl(remote(path) ?? "");
  const declared = code.find((repository) => repository.key === key) ?? code.find((repository) => repository.repo.split("/", 2)[1] === key);
  if (named === undefined || declared === undefined || declared.repo.toLowerCase() === named.toLowerCase()) return [];
  return [[declared.repo, warned(`declaration of ${named}`, `project.json declares ${declared.repo} for a clone whose origin is ${named}`, `change ${declared.repo} to ${named} in \`code\` of project.json`)]];
}

/**
 * One row for each repository the project declares (A11-292): a reviewer of its pull requests must find its clone. The reviewer's seat is named for the repository's KEY (`reviewer-<key>-<n>`) and
 * the clone is found from what that label reads back as, so a key the label cannot carry (`.github`, a key ending in `-<digits>`) is a repository whose pull requests are never reviewed, and a
 * declared repository with no clone under its key or its name is the same. The primary is reviewed from the tick's own checkout and needs no clone, so it has no row. A machine with no project
 * (a ticket-only host, `diagnose` asks nothing of it) declares no repository, so it has none; a declaration that cannot be read is one row that says so.
 * @param settings The host file's ticket settings, or null when there are none.
 * @param dependencies The doctor's dependencies, with the declared repositories.
 */
export async function repositoryCloneChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Promise<Check[]> {
  if (settings === null) return [];
  const read = await declaredOrWhy(dependencies);
  if ("why" in read) return [failed("repository clones", `the project's repositories cannot be read (${read.why})`, "fix project.json, or set ATOMAUT_HOST to the host file of the project")];
  const { code } = read;
  const rows: Check[] = [];
  const withKey = code.filter(({ key }) => key !== "");
  const remote = (await dependencies.cloneRemotes?.(settings.clones)) ?? (() => undefined);
  for (const declared of withKey) rows.push(await cloneCheckOf({ declared, code, clones: settings.clones, remote, dependencies }));
  return rows;
}

async function declaredOrWhy(dependencies: DoctorDependencies): Promise<DeclaredOrWhy> {
  try {
    return { code: await dependencies.declaredRepositories() };
  } catch (error) {
    return { why: messageOf(error) };
  }
}

/**
 * The row for one declared repository (`declared`, with the `code` it is declared in, the host's `clones`, `remote` which reads their origins, and the `dependencies` that answer for its name): its key must read back from the reviewer's label, and a clone must have it as its origin, or be listed under the key or the repository's name.
 */
async function cloneCheckOf({ declared, code, clones, remote, dependencies }: CloneCheckInput): Promise<Check> {
  const { key, repo } = declared;
  const name = `clone of ${repo}`;
  const label = reviewerSeat({ repoKey: key, number: 1 });
  const read = reviewerInstance(label)?.key;
  if (read !== key) return unreadableKeyRow(declared, label, read);
  const byOrigin = cloneOfRepository(clones, repo, { code, remote, owner: repo.split("/", 1)[0] });
  const found = byOrigin === undefined ? cloneOfDeclared(clones, key, code) : { clone: byOrigin.path };
  if ("tried" in found) return missingCloneCheck({ repo, tried: found.tried }, clones, dependencies);
  if (!isAbsolute(found.clone)) return failed(name, `${found.clone} is not an absolute path`, "name the clone by its absolute path in `clones` of the host file");
  return ok(name, `${found.clone}, found from the reviewer label \`${label}\``);
}

/**
 * The failing row for a declared repository whose key does not survive a reviewer's label.
 * @param declared The declared repository, with its key.
 * @param label The reviewer's seat label the key was written into.
 * @param read The key the label reads back as, or undefined when it reads back as no reviewer.
 */
function unreadableKeyRow(declared: DeclaredRepository, label: string, read: string | undefined): Check {
  const { key, repo } = declared;
  return failed(`clone of ${repo}`, `its key \`${key}\` does not survive a reviewer's label: \`${label}\` reads back as ${read === undefined ? "no reviewer" : `the key \`${read}\``}, so no pull request of ${repo} is reviewed`,
    `give ${repo} a key of lower-case letters, digits and hyphens that does not end in \`-<digits>\`, in \`code\` of project.json`);
}

/**
 * The row for a declared repository with no clone. A repository the code host now knows by another name has been moved (a transfer or a rename), and cloning it from the old name brings back the hold the transfer check
 * put on it (HEY-247), so the row says where it went and its repair clones nothing. A host that did not answer is not "has not moved": nothing is cloned on this pass, and the next asks again.
 * @param missing the declared repository and the keys its clone was looked for under
 * @param clones the host file's clones
 * @param dependencies the repair seams, and the code host's answer about a repository's current name
 * @returns the row
 */
async function missingCloneCheck(missing: Readonly<MissingClone>, clones: TicketSettings["clones"], dependencies: Pick<DoctorDependencies, "repairs" | "currentRepositoryName">): Promise<Check> {
  const { repo: repository } = missing;
  const { repairs } = dependencies;
  const plain = withRepair(missingCloneRow(missing), repairs === undefined ? undefined : cloneRepair(repository, clones, repairs));
  const answer = await answerOrUndefined(dependencies.currentRepositoryName, repository);
  const why = answer === undefined ? null : notClonedBecause(repository, answer);
  if (why === null) return plain;
  const fix = typeof answer === "string" ? `remove or rename ${repository} in \`code\` of project.json (it is ${answer} now)` : plain.fix;
  return withRepair({ ...plain, detail: `${plain.detail}; ${why}`, fix }, repairs === undefined ? undefined : refusedClone(repository, why));
}

/**
 * The failing row for a declared repository that no clone of the host file answers to.
 * @param missing the declared repository and the keys its clone was looked for under
 * @returns the row, with no repair
 */
function missingCloneRow(missing: Readonly<MissingClone>): Check {
  const { repo: repository, tried } = missing;
  return failed(`clone of ${repository}`, `host.json \`clones\` has no clone for ${repository} under ${tried.map((key) => `\`${key}\``).join(" or ")}, so a reviewer of it has no checkout`,
    `add \`"${tried.at(-1)}": "<absolute path of the clone>"\` to \`clones\` in the host file`);
}

/**
 * Why `repository` is not cloned when the code host names it `answer`, or `null` when it is to be: the same name in other letters is the transfer check's own comparison.
 * @param repository the declared repository
 * @param answer what the code host calls it now, when a rate limit lets it be asked, or why it could not be asked when it did not answer
 * @returns the reason, or `null`
 */
function notClonedBecause(repository: string, answer: CurrentName | Unreadable): string | null {
  if (typeof answer !== "string" && !isUnreadable(answer)) return `could not check what ${repository} is called now: rate limited, retry after ${answer.rateLimitedUntil}, so it is not cloned on this pass and the next pass asks again`;
  if (isUnreadable(answer)) return `the code host did not answer about ${repository} (it may be unreachable, or closed to this account), so it is not cloned on this pass and the next pass asks again`;
  return answer.toLowerCase() === repository.toLowerCase() ? null : `${repository} is now ${answer}, so it is not cloned from its old name (the transfer check would hold it again)`;
}

/**
 * The current name of a repository from the code host's reader, or why it could not be asked when that reading fails; undefined when there is no reader.
 * @param reader the code host's reader of a repository's current name, when there is one
 * @param repository the repository whose current name is asked
 */
async function answerOrUndefined(reader: DoctorDependencies["currentRepositoryName"], repository: string): Promise<CurrentName | Unreadable | undefined> {
  try {
    return await reader?.(repository);
  } catch {
    return { unreadable: "the code host did not answer" };
  }
}

/**
 * A repair that runs nothing and answers `ok: false` with `why`, so that the update's log says `could not repair clone of <repo>: <reason>` and a row with no repair is not silent there.
 * @param repository the declared repository
 * @param why the reason it is not cloned
 * @returns the repair
 */
function refusedClone(repository: string, why: string): Repair {
  return { says: `report that ${repository} was not cloned, and clone nothing`, run: async () => ({ ok: false, line: `${repository} was not cloned: ${why}` }) };
}

function cloneRepair(repository: string, clones: TicketSettings["clones"], repairs: RepairSeams): Repair {
  return {
    says: `clone ${repository} beside the other clones and add it to \`clones\` in the host file`,
    run: async () => {
      try {
        return { ok: true, line: `cloned ${repository}, held under \`${await repairs.cloneRepository(repository, clones)}\`` };
      } catch (error) {
        return { ok: false, line: cloneFailureLine(repository, error) };
      }
    },
  };
}

function cloneFailureLine(repository: string, error: unknown): string {
  const why = String((error as Error)?.message ?? error).split("\n", 1)[0];
  return `${REFUSED_BY_HOST.test(why) ? "left for a person (access): " : ""}the clone of ${repository} failed: ${why}`;
}
