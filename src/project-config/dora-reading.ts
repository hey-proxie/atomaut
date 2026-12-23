// @ts-check
/**
 * The `dora` list of the declaration: which repositories the daily DORA reading covers, where each one's releases are read, and the adopter flags that decide which of its changes count.
 * It reads only the field-reads module, and `project-config.ts` imports it.
 */

import { ProjectDeclarationRefusal, checkRepo, describe, isObject, requiredField, requiredString } from "./declaration-field-reads.ts";

/**
 * where a repository's releases are read: a published npm version (the registry's `time` map), or a `v*` tag with a GitHub Release
 */
export type DoraRelease = { kind: "npm", package: string } | { kind: "tag" };
/**
 * one repository the daily DORA reading covers (`dora.ts`). `adopterFacing` (#4378) is `false` for a repository whose releasable change reaches no outside adopter (the org's own
 * tooling): the PRIMARY milestone's rule reads it, and nothing else does. ABSENT means `true` and is not filled in, so a declaration that never names it reads exactly as before.
 * `adopterDocs` (a11ign/a11ign#4084) lists path prefixes an outside adopter READS but that ship no code (`README.md`, `docs/try-it.md`): they count as adopter-facing for the PRIMARY milestone and for
 * nothing else. It is NOT a second `releasablePaths`: the releasable-change decision (`dora.ts`, `release-behind-main.ts`) and the 60% product share never read it. ABSENT stays absent.
 */
export type DoraRepository = { repo: string, release: DoraRelease, releasablePaths: string[], adopterFacing?: boolean, adopterDocs?: string[] };

/**
 * The repositories the daily DORA reading covers (`dora.ts`), and where each one's releases are read. `agent-org` names no project, so which
 * repositories and where is DECLARED here. An ABSENT field reads as an empty list, for the reason `leakPatterns` does: it adds a report and answers
 * no question about WHICH project this is. A PRESENT entry is held to the same rule as every other, and a repository declared twice is refused.
 * @param declaration the parsed declaration object
 * @param source what to call it in a refusal
 */
export function readDora(declaration: Record<string, unknown>, source: string): DoraRepository[] {
  if (!Object.hasOwn(declaration, "dora")) return [];
  const list = declaration.dora;
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusal({ field: "dora", reason: `it must be a list, not ${describe(list)}`, source: source });
  const seen: Set<string> = new Set();
  return list.map((entry, index) => readDoraEntry({ entry, at: `dora[${index}]`, source, seen }));
}

function readDoraEntry({ entry, at, source, seen }: { entry: unknown, at: string, source: string, seen: Set<string> }): DoraRepository {
  if (!isObject(entry)) throw new ProjectDeclarationRefusal({ field: at, reason: `it must be an object, not ${describe(entry)}`, source: source });
  const repo = requiredString({ holder: entry, name: "repo", path: `${at}.`, source: source });
  checkRepo(`${at}.repo`, repo, source);
  if (seen.has(repo)) throw new ProjectDeclarationRefusal({ field: `${at}.repo`, reason: `\`${repo}\` is declared twice in \`dora\``, source: source });
  seen.add(repo);
  return { repo, release: readDoraRelease(entry, at, source), releasablePaths: readReleasablePaths(entry, at, source), ...readAdopterFacing(entry, at, source), ...readAdopterDocs(entry, at, source) };
}

/**
 * a11ign/a11ign#4084: `adopterDocs` when the entry names it: a non-empty list of non-empty path prefixes, refused on an entry declared `adopterFacing: false` (a tooling repository's documents reach no
 * outside adopter, so naming them is a contradiction and not an override). Absent stays absent, so nothing that does not name it changes.
 * @param entry the repository's entry in `dora`
 * @param at where the entry sits in the declaration, such as `dora[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 * @returns the outside-adopter path prefixes, when the entry names them
 */
function readAdopterDocs(entry: Record<string, unknown>, at: string, source: string): { adopterDocs?: string[]; } {
  if (!Object.hasOwn(entry, "adopterDocs")) return {};
  const paths = entry.adopterDocs;
  const isMalformedPaths = !Array.isArray(paths) || paths.length === 0 || paths.some((path) => typeof path !== "string" || path === "");
  if (isMalformedPaths) {
    throw new ProjectDeclarationRefusal({ field: `${at}.adopterDocs`, reason: "it must be a non-empty list of path prefixes an outside adopter reads", source: source });
  }
  if (entry.adopterFacing === false) {
    throw new ProjectDeclarationRefusal({ field: `${at}.adopterDocs`, reason: "the repository is declared `adopterFacing: false`, so its documents reach no outside adopter and cannot be declared as ones an adopter reads", source: source });
  }
  return { adopterDocs: paths };
}

/**
 * #4378: `adopterFacing` when the entry names it, which must be a boolean: a string `"false"` is refused rather than read as truthy, since the key exists to take a repository OUT of a count.
 * @param entry the repository's entry in `dora`
 * @param at where the entry sits in the declaration, such as `dora[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 * @returns the adopter flag, when the entry names it
 */
function readAdopterFacing(entry: Record<string, unknown>, at: string, source: string): { adopterFacing?: boolean; } {
  if (!Object.hasOwn(entry, "adopterFacing")) return {};
  const value = entry.adopterFacing;
  if (typeof value !== "boolean") throw new ProjectDeclarationRefusal({ field: `${at}.adopterFacing`, reason: `it must be true or false, not ${describe(value)}`, source: source });
  return { adopterFacing: value };
}

/**
 * @param entry the repository's entry in `dora`
 * @param at where the entry sits in the declaration, such as `dora[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 * @returns the path prefixes that make a change releasable
 */
function readReleasablePaths(entry: Record<string, unknown>, at: string, source: string): string[] {
  const paths = requiredField({ holder: entry, name: "releasablePaths", path: `${at}.`, source: source });
  const isMalformedPaths = !Array.isArray(paths) || paths.length === 0 || paths.some((path) => typeof path !== "string" || path === "");
  if (isMalformedPaths) {
    throw new ProjectDeclarationRefusal({ field: `${at}.releasablePaths`, reason: "it must be a non-empty list of path prefixes (a pull request touching none of them is not a releasable change)", source: source });
  }
  return paths;
}

/**
 * @param entry the repository's entry in `dora`
 * @param at where the entry sits in the declaration, such as `dora[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 * @returns where the entry's releases are read
 */
function readDoraRelease(entry: Record<string, unknown>, at: string, source: string): DoraRelease {
  const release = requiredField({ holder: entry, name: "release", path: `${at}.`, source: source });
  if (!isObject(release)) throw new ProjectDeclarationRefusal({ field: `${at}.release`, reason: `it must be an object, not ${describe(release)}`, source: source });
  const kind = requiredString({ holder: release, name: "kind", path: `${at}.release.`, source: source });
  if (kind === "tag") return { kind };
  if (kind !== "npm") throw new ProjectDeclarationRefusal({ field: `${at}.release.kind`, reason: `\`${kind}\` is not \`npm\` or \`tag\``, source: source });
  const name = requiredString({ holder: release, name: "package", path: `${at}.release.`, source: source });
  if (name === "") throw new ProjectDeclarationRefusal({ field: `${at}.release.package`, reason: "it is empty", source: source });
  return { kind, package: name };
}
