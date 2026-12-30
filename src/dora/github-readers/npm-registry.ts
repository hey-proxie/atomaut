/** An npm package as its registry has it: the releases in the window and the dist-tags. */
import { isShaped } from "../../lib/shaped.ts";
import type { NpmDocument, NpmReleasesFromOptions, NpmRepository } from "../github-readers.types.ts";
import type { Release, ReleaseWindow, Repository } from "../index.types.ts";
import { READ_TIMEOUT_SECONDS, run } from "../read-budget.ts";
import { NEVER_PUBLISHED } from "../reading-rules.ts";
import { commitOf, resolveCommit } from "./commit-lookups.ts";
import { attestedCommit } from "./provenance.ts";

const HTTP_OK = "200";
const HTTP_NOT_FOUND = "404";

/** @param name @returns {Error} */
const neverPublished = (name: string): Error => Object.assign(new Error(`the registry has no package ${name}`), { code: NEVER_PUBLISHED });

/**
 * A version that held a package NAME (`0.0.0-reserved.0`, `0.0.0-stage`): published to reserve it, never a deployment of anything.
 * @param version the version to judge
 */
export const isNameReservation = (version: string) => version.startsWith("0.0.0-");

/**
 * curl runs without `-f`, because `-f` would make a 404 (never published) and a failed read the same exit status.
 * @param repository the npm repository whose releases are read
 * @param window the read's window
 * @param window.since the start of the window, as an ISO time
 * @param window.tagCommit the commit a tag names, read from the clone; `null` when the clone does not hold the tag
 * @returns the releases in the window
 */
export function npmReleases(repository: NpmRepository, { since, tagCommit }: ReleaseWindow): Release[] {
  const url = `https://registry.npmjs.org/${repository.release.package.replace("/", "%2f")}`;
  const answer = run("curl", ["-sS", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", "-w", "\n%{http_code}", url]);
  const split = answer.lastIndexOf("\n");
  const status = answer.slice(split + 1);
  if (status === HTTP_NOT_FOUND) throw neverPublished(repository.release.package);
  if (status !== HTTP_OK) throw new Error(`the registry answered HTTP ${status} for ${repository.release.package}`);
  return npmReleasesFrom({ document: registryDocument(answer.slice(0, split), repository.release.package), repository, since, commits: { commitOf: (repositoryName, ref) => tagCommit?.(ref) ?? commitOf(repositoryName, ref), attestedCommit } });
}

function registryDocument(text: string, npmPackage: string): NpmDocument {
  const document: unknown = JSON.parse(text);
  if (!isShaped<NpmDocument>(document)) throw new Error(`the registry's document for ${npmPackage} is not an object`);
  return document;
}

/**
 * The releases of an npm package from its registry document: name reservations dropped, and each version in the window placed by its `gitHead`, then its
 * tag, then its attestation. The attestation read costs ONE request per release in the window that has neither of the first two. A package published through CI provenance has no `gitHead` and no tag, so its attestation is the one place its commit is named.
 * @param input @returns {Release[]}
 * @param input.document the document
 * @param input.repository the repository
 * @param input.since the string
 * @param input.commits the CommitReaders
 */
export function npmReleasesFrom({ document, repository, since, commits }: NpmReleasesFromOptions): Release[] {
  const npmPackage = repository.release.package;
  return Object.entries(document.versions ?? {}).filter(([version]) => !isNameReservation(version)).map(([version, meta]) => ({
    id: version, publishedAt: document.time?.[version] ?? "", deprecated: Boolean(meta.deprecated),
    commit: resolveCommit({ publishedAt: document.time?.[version], since, known: meta.gitHead,
      lookups: [() => commits.commitOf(repository.repo, `v${version}`), () => commits.attestedCommit(npmPackage, version)] }),
  }));
}

/** @param npmPackage @returns {string | null} the version the `latest` dist-tag names; throws when the registry cannot say */
export function latestTag(npmPackage: string): string | null {
  const { latest } = distributionTagsOf(npmPackage);
  return typeof latest === "string" ? latest : null;
}

/** @param npmPackage @returns {Record<string, string>} the package's dist-tags; throws when the registry cannot say */
export function distributionTagsOf(npmPackage: string): Record<string, string> {
  const url = `https://registry.npmjs.org/-/package/${npmPackage.replace("/", "%2f")}/dist-tags`;
  const tags: unknown = JSON.parse(run("curl", ["-sSf", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", url]));
  if (!isShaped<Record<string, string>>(tags)) throw new Error(`the registry's dist-tags for ${npmPackage} are not a map`);
  return tags;
}

export const isNpm = (repository: Repository): repository is NpmRepository => repository.release.kind === "npm";
