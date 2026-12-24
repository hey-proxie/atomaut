// @ts-check
/**
 * This file imports nothing, because ticket mode reads it on a host with no project.
 */

/**
 * The paths in the output of `git status --porcelain -z`, each as git has it: never quoted or escaped in that form. An entry is two status letters, a space and the path. A rename or a copy gives its new path, and the field after it, its
 * old one, is dropped. PURE.
 * @param output what `git status --porcelain -z` printed
 */
export function statusPaths(output: string): string[] {
  const paths: string[] = [];
  const fields = output.split("\0").values();
  for (const entry of fields) {
    if (entry === "") continue;
    paths.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) fields.next();
  }
  return paths;
}
