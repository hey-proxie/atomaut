// @ts-check
/** module: which files two runs may change side by side -- docs, markdown and tests, which the rebase a run makes anyway settles (HEY-297) -- PURE, and it imports nothing */

/** A folder whose whole contents are tests. */
const TEST_FOLDERS: ReadonlySet<string> = new Set(["test", "tests", "__tests__"]);

/** A file named as a test: `x.test.ts`, `x.spec.ts`, `test_x.py`, `x_test.py` or `x_test.go`. */
const TEST_NAME = /\.(?:test|spec)\.|^test_.*\.py$|_test\.(?:py|go)$/;

/**
 * Whether `inRepository`, a path within its repository, is one where two changes merge without harm: it is under the root `docs/`, it is markdown, or it is a test file or inside a test folder. A folder claim (`inRepo` ends in `/`)
 * counts the same way. PURE.
 */
export function isMergeHarmless(inRepository: string): boolean {
  if (inRepository.startsWith("docs/")) return true;
  const folders = inRepository.split("/");
  const name = folders.pop() ?? "";
  return folders.some((folder) => TEST_FOLDERS.has(folder)) || name.endsWith(".md") || TEST_NAME.test(name);
}
