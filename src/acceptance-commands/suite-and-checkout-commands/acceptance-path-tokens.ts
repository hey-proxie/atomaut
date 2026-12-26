/**
 * Pulls the repo-relative file paths out of an Acceptance command line, keeping only those whose first segment is a real top-level directory.
 */
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import type { PathTokenOptions } from "./acceptance-path-tokens.types.ts";

/**
 * A whole TOKEN that is shaped like a repo-relative path -- glob metacharacters INCLUDED, deliberately.
 *
 * `*`, `?`, `[`, `]`, `{` and `}` are in the class so that `packages/**\/*.test.ts` MATCHES here and is
 * then exempted by name below. Leaving them out would exempt globs by accident, which reads identically
 * in the output and cannot be shown to be doing anything -- the exemption has to be a decision a mutation
 * can remove.
 *
 * ANCHORED WHOLE-TOKEN, never scanned out of the middle of one. `node -e "import('./packages/x/y.mjs')"`
 * carries a path inside a quoted argument this does not see, and that is the intended limit: a path this
 * cannot isolate is a path it must not make claims about (#728's rule, one function down).
 */
const ACCEPTANCE_PATH_TOKEN = /^[A-Za-z0-9_.@,+{}[\]*?-]+(?:\/[A-Za-z0-9_.@,+{}[\]*?-]+)+$/;
/** The metacharacters that make a token a pattern a RUNNER expands, rather than a file anyone can open. */
const GLOB_METACHARACTERS = /[*?[\]{}]/;
/** A trailing extension -- what separates `packages/lab/x.test.ts` from a ref like `origin/main`. */
const FILE_EXTENSION = /\.[A-Za-z0-9]{1,10}$/;

/**
 * THE REPO-RELATIVE FILES A COMMAND NAMES -- #1943, and NARROWER THAN "every path-shaped argument".
 *
 * `testFileArgumentsResolve` below refuses to generalise past `tsx --test`, and its stated reason is the
 * right one: *"treating every argument to every command as a file path would produce false refusals on
 * the many acceptance commands that take URLs, flags, or option values that merely look like paths."*
 * This does not overturn that; it narrows what counts as a path until the false refusals are gone, and
 * then MEASURES the result rather than asserting it.
 *
 * Three filters, each earning its place against a real token measured over the 28 open rows carrying an
 * Acceptance section on 2026-09-22:
 *
 *   a GLOB          `packages/lab/src/**\/*.test.ts` is expanded by a runner. Nothing can `stat` it, and
 *                   neither of the two remedies a refusal would offer applies to it.
 *   NO EXTENSION    `origin/main`, `owner/repo`, `.venv/bin/python` are path-SHAPED and name no
 *                   file in this tree. The same `\.[A-Za-z]{2,4}` discipline `pathInProse` already uses.
 *   AN UNTRACKED    `runs/model-candidate/acceptance-report.json` (#1929's own Acceptance) is PRODUCED by
 *   TOP-LEVEL DIR   the two commands above it, and `runs/` is gitignored -- so it can never exist in a
 *                   fresh checkout and can never be declared in a `## Region`, which declares tracked
 *                   files a PR will touch. A refusal whose two remedies are both unavailable is the shape
 *                   #741 ruled against. `trackedTopLevelDirectories()` is the repo's own derived answer to which
 *                   roots are real (#1158), not a second hand-written list.
 *
 * WHAT THIS THEREFORE DOES NOT CATCH, and it is a silent miss rather than a wrong answer: a typo in the
 * FIRST segment (`package/lab/x.ts`), a path inside a quoted argument, and an extensionless script like
 * `scripts/git-hooks/pre-push`. Each is a real file this cannot speak about; none of them is refused
 * wrongly.
 *
 *
 * @param command the command whose repo-relative paths are extracted
 * @param [options] the extraction's seams: the tree's top-level directories
 * @param options.trackedDirs the tree's top-level directories; a test passes its own
 *   so the rule can be checked without reading the repository it runs in
 * @returns deduplicated, in the order the command names them
 */
export function acceptancePathTokens(command: string, { trackedDirs: trackedDirectories = trackedTopLevelDirectories() }: PathTokenOptions = {}): string[] {
  const tracked = new Set(trackedDirectories);
  return commandPathTokens(command)
    .filter((token) => tracked.has(token.slice(0, token.indexOf("/"))));
}

/**
 * The same extraction WITHOUT the tracked-directory filter -- every repo-relative-looking path a command
 * names, including the `runs/` ones `acceptancePathTokens` drops.
 *
 * #1973 SPLIT THIS OUT rather than copying it. `acceptancePathTokens`' three filters exist to keep a
 * refusal followable (see its own header), and the untracked-root one is the reason a `runs/` path is
 * exempt from the EXISTENCE check -- correctly, since it is produced rather than committed. But the
 * lab-fetch check below is about a path that is WRONG rather than absent, and its remedy is a rename the
 * filer can make without a corpus, so it must see exactly the tokens that filter removes. Two spellings
 * of "which words in this command are paths" is the drift #959 is about, one document along.
 *
 * Bash ignores an unquoted `#` and everything after it, so the trailing comment is cut first; otherwise a prose
 * tail becomes a list of files nothing on disk could ever match.
 *
 * @param command the command line whose paths are read
 * @returns deduplicated, in the order the command names them
 */
export function commandPathTokens(command: string): string[] {
  const withoutTrailingComment = command.replace(/(?:^|\s)#.*$/, "");
  const named = withoutTrailingComment.split(/\s+/).filter(Boolean)
    .map((raw) => acceptancePathToken(raw))
    .filter((token) => token !== null);
  return [...new Set((named as string[]))];
}

/**
 * One raw whitespace-delimited token, reduced to the repo-relative path it names, or `null`.
 *
 * @param rawToken the whitespace-delimited token as the command writes it
 */
function acceptancePathToken(rawToken: string): string | null {
  const unquoted = rawToken.replace(/^['"`]+/, "").replace(/['"`]+$/, "");
  const assigned = unquoted.includes("=") ? unquoted.slice(unquoted.lastIndexOf("=") + 1) : unquoted;
  const token = assigned.replace(/^['"`]+/, "").replace(/^\.\//, "");
  if (token.startsWith("-") || GLOB_METACHARACTERS.test(token)) return null;
  return ACCEPTANCE_PATH_TOKEN.test(token) && FILE_EXTENSION.test(token) ? token : null;
}
