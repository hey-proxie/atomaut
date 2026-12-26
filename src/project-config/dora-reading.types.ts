/** where a repository's releases are read: a published npm version (the registry's `time` map), or a `v*` tag with a GitHub Release */
export type DoraRelease = { kind: "npm", package: string } | { kind: "tag" };

/**
 * one repository the daily DORA reading covers (`dora.ts`). `adopterFacing` (#4378) is `false` for a repository whose releasable change reaches no outside adopter (the org's own
 * tooling): the PRIMARY milestone's rule reads it, and nothing else does. ABSENT means `true` and is not filled in, so a declaration that never names it reads exactly as before.
 * `adopterDocs` (a11ign/a11ign#4084) lists path prefixes an outside adopter READS but that ship no code (`README.md`, `docs/try-it.md`): they count as adopter-facing for the PRIMARY milestone and for
 * nothing else. It is NOT a second `releasablePaths`: the releasable-change decision (`dora.ts`, `release-behind-main.ts`) and the 60% product share never read it. ABSENT stays absent.
 */
export type DoraRepository = { repo: string, release: DoraRelease, releasablePaths: string[], adopterFacing?: boolean, adopterDocs?: string[] };

/** One entry of `dora` as it is read: the entry, where it sits, the declaration's name, and the repositories already read. */
export type DoraEntryRead = { entry: unknown, at: string, source: string, seen: Set<string> };

/** The `adopterDocs` an entry names, when it names them. */
export type AdopterDocumentationRead = { adopterDocs?: string[]; };

/** The `adopterFacing` flag an entry names, when it names it. */
export type AdopterFacingRead = { adopterFacing?: boolean; };
