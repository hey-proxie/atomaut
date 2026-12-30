/**
 * The census of the git spawns in the tool's own source and tests: which files can spawn git, what command each spawn names, and which files
 * scrub `GIT_*` from it or are exempted with a reason. The tests that hold it are in `git-spawn-classification.test.ts`; which files spawn git,
 * the commands they name and the exemptions are modules in `spawn-census/`.
 */
import { toolSources, toolTests } from "../tool-copy/tool-source.ts";
import type { ToolFile } from "../tool-copy/tool-source.types.ts";
import type { SpawnCommand } from "./spawn-census.types.ts";
import { COMMAND_IS_NOT_GIT, COMMAND_SUPPLIED_BY_OPERATOR } from "./spawn-census/exemptions.ts";
import { spawnCommands } from "./spawn-census/spawn-commands.ts";

/**
 * The two modules a git-shelling file may import to be classified SAFE, matched by the specifier's LAST SEGMENT rather than its full path: every
 * real call site imports one of these as `@hey-proxie/toolchain/lib/git-env` or `@hey-proxie/toolchain/lib/git-sandbox` (a11ign/agent-org#522; the tool held
 * its own copies at `./lib/git-environment.ts` until then), and a spelling with the `.ts` is still one. (The product's third, `git-safe-env.mjs`, is
 * worker-fleet's and never reaches this tool.)
 */
const CANONICAL_HELPER_IMPORT = /\b(?:from\s+|import\s*\(\s*)["'][^"']*\/(?:git-env|git-environment|git-sandbox)(?:\.ts)?["']/;

/**
 * Every `.ts`/`.mjs` file in the tool's `src/`: its source AND its tests, a test that spawns git being the original motive. The canonical
 * helpers are not in this tree to be set aside: they are the toolchain's, and carry their own tests there.
 */
export function trackedSourceFiles(): ToolFile[] {
  return [...toolSources(), ...toolTests()];
}

const REASON: Record<"git" | "unresolved", string> = {
  git: "resolves to git, and its file does not import and call a canonical scrubbing helper",
  unresolved: "command is not a string literal and cannot be shown not to be git: scrub it through a canonical helper, or exempt it in COMMAND_IS_NOT_GIT with a reason",
};

/**
 * The spawns in a file whose command can be git and whose file neither scrubs nor is exempted, each named by its verdict.
 *
 * @param file the file's path, as the tracked list names it
 * @param executable the file's own text, with its comments stripped
 */
export function unscrubbedCommands(file: string, executable: string): string[] {
  if (usesCanonicalHelper(executable)) return [];
  const problems: string[] = [];
  for (const spawn of spawnCommands(executable)) {
    const problem = unscrubbedProblem(file, spawn);
    if (problem !== null) problems.push(problem);
  }
  return problems;
}

function unscrubbedProblem(file: string, { argument, verdict }: SpawnCommand): string | null {
  if (verdict === "not-git") return null;
  const isExempt = verdict === "unresolved" && (Object.hasOwn(COMMAND_IS_NOT_GIT, file) || Object.hasOwn(COMMAND_SUPPLIED_BY_OPERATOR, file));
  if (isExempt) return null;
  return `${file}: spawn(${argument}, ...) ${REASON[verdict]}`;
}

/**
 * Imports one of the canonical helpers (by the specifier's last segment, so the package's and a relative one both count) AND actually calls it.
 *
 * @param executable the file's text, with its comments stripped
 */
export function usesCanonicalHelper(executable: string): boolean {
  if (!CANONICAL_HELPER_IMPORT.test(executable)) return false;
  return /\bsandboxGitEnv(?:ironment)?\(/.test(executable) || /\bwithGitSandbox\(/.test(executable);
}
