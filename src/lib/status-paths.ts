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
  for (const entry of fields) if (entry !== "") paths.push(pathOf(entry, fields));
  return paths;
}

/**
 * The path `entry` names, after taking the old name of a rename or copy out of `rest`, the fields still to be read.
 * @param entry one entry's field: its status letters, a space and its path
 * @param rest the fields after it
 */
function pathOf(entry: string, rest: Iterator<string>): string {
  if (/[RC]/.test(entry.slice(0, 2))) rest.next();
  return entry.slice(3);
}
