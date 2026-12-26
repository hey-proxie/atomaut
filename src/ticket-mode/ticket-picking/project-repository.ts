
// @ts-check

/** A GitHub address in a project's summary: `github.com/<owner>/<repo>`, with or without a scheme, and an optional `.git` or `/` after the repository. */
const ADDRESS = /(?:https?:\/\/)?github\.com\/[\w.-]+\/([\w.-]+?)(?:\.git)?\/?(?=\s|$)/;

/**
 * The repository a project's summary names, as one of this machine's clones, or null. The name is the address's `<repo>`, never a folder: it is
 * returned only when it is one of `clones`, the host file's keys (A11-70). PURE.
 * @param summary the project's summary, or null or undefined when it has none
 * @param clones the names of this machine's clones
 */
export function repositoryOfProject(summary: string | null | undefined, clones: readonly string[]): string | null {
  const repository = ADDRESS.exec(summary ?? "")?.[1];
  return repository !== undefined && clones.includes(repository) ? repository : null;
}
