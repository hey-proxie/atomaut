/**
 * Split out of `src/region-paths.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BARE_ROOT_ITEM, DIRECTORY_ITEM, EXCLUSION_LABEL, FENCE_LINE, NOT_A_COMMIT, ROOT_FILE_CANDIDATE, defaultTree, trackedFilesUnder, withoutExclusionParagraphs. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "./project-config.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";

/** The tree a region is read against by default: the project's checkout, or the worker's own tree when the host declares no project (`isTicketOnlyHost`). */
export const defaultTree = (): string => (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? process.cwd() : HOME_CHECKOUT);

/**
 * How many tracked files sit under `prefix`. Injected in tests so the count is not a corpus read.
 * @param prefix @returns {number}
 */
export function trackedFilesUnder(prefix: string): number {
  try {
    const out = execFileSync("git", ["ls-files", "--", prefix],
      { encoding: "utf8", env: sandboxGitEnv() });
    return out.split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
}

/**
 * #975: A ROOT-LEVEL FILE NAMED IN A REGION IS A DECLARATION -- `package.json`, `CLAUDE.md`, `README.md`.
 *
 * `PATH_IN_PROSE` needs one of four prefixes, so a Region naming the repository's most-edited files declared
 * NOTHING for them and the claim-time overlap check was blind to them. Measured on 2026-09-11: 10 of 66 open
 * rows named a root file the parser dropped, found while matching #921's Region to PR #973.
 *
 * ANCHORED TO THE TREE, not to "any word with a dot". A candidate counts only when `origin/main` has a file
 * of that name at the root, so `evidence.json` in prose about a capture declares nothing, while
 * `eslint.config.js` does. That is the same discipline `DIRECTORY_ITEM` has: a rule a person can check against
 * something real, rather than a shape that happens to look like a path.
 *
 * #2959: A ROOT DOTFILE (`.gitignore`, `.npmrc`, `.pnpmfile.cjs`) IS A CANDIDATE TOO. The first alternative
 * takes a leading dot with NO extension required (`.gitignore` has none), and ends on a word character so a
 * sentence's closing full stop is not swallowed into the name. Measured on #2897: the Region listed `.gitignore`,
 * the old shape could not begin with a dot, and `pr:open` refused the row's own file. A dotfile one level down
 * (`scripts/.gitignore`) and `./.gitignore` still do not match: the character before the dot must be a delimiter.
 */
export const ROOT_FILE_CANDIDATE = /(?:^|[\s`"'([])(\.[A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?|[A-Za-z0-9_][A-Za-z0-9_.-]*\.[A-Za-z0-9]{1,10})(?=$|[\s`"',.;:)\]])/g;

// #2233: A PARAGRAPH DECLARING A PATH OUT IS NOT THE ROW DECLARING IT IN. `linesUntilNextHeading` runs to
// the next heading, so a Region section swallows every bold-labelled paragraph after its fence -- including
// the one whose whole job is to say a path is NOT this row's. #2230's read *"**Deliberately NOT in the
// Region: ... `.github/workflows/nightly.yml`.**"*, `declaredRegionFiles` returned that workflow, and it is
// the ONE path lane in `docs/lane-ownership.json`: the row was labelled `lane:ceo`, which refuses every
// other session, for a workflow it had said in terms it would not touch. It is #1988's shape one section
// over (`SCOPE_DISCLAIMER` in `acceptance-commands.ts`), which fixed only the Acceptance span -- and the
// Region span is the one feeding BOTH the lane label and B4 file-overlap.
//
// A NAMED LIST OF LABELS, NEVER AN INFERRED ONE, for #1988's reason: a list somebody chose is what makes
// trimming on it safe, and what is derived is only how far the paragraph reaches. The spellings are the
// ones the population has -- measured 2026-09-24 over the 80 open rows' Region sections, every
// bold-opened paragraph after a fence: three declare a path out, and they are `**Deliberately NOT in the
// Region: ...**` (#2230), `**Deliberately out of the Region, ...**` (#2233) and a bold lead-in carrying
// the path itself, `**\`.github/workflows/ci.yml\` is deliberately NOT reserved here.**` (#2208 -- the
// same defect, and the reason the label may follow other bold text). Two more spellings, `Not in scope`
// and `Not in the Region`, are named although NO open row uses them: they are the obvious wording, #1988
// found `Not in scope` in nine bodies, and the next author will not have read this list. Bold is REQUIRED: a sentence that merely
// says "not in scope" mid-line is prose, and prose is left to the path grammar.
const EXCLUSION_LABEL = /^\s*(?:\*\*|__)[^\n]*?(?<![A-Za-z0-9])(?:deliberately (?:not|out)\b|not in the region\b|not in scope\b|out of the region\b)/i;

/**
 * `lines` minus every exclusion paragraph -- label line and continuations, up to the first blank line or
 * fence -- outside a code fence. A blank line ends it: a Region's paragraphs are blank-line separated, and
 * a path on the far side of one is the row's own. Lines inside a fence are never trimmed, so a fenced path
 * beneath an exclusion label still declares.
 * @param lines @returns {string[]}
 */
export function withoutExclusionParagraphs(lines: string[]): string[] {
  let inFence = false;
  let inExclusion = false;
  return lines.filter((line) => {
    if (FENCE_LINE.test(line)) { inFence = !inFence; inExclusion = false; return true; }
    if (inFence) return true;
    if (line.trim() === "") { inExclusion = false; return true; }
    if (EXCLUSION_LABEL.test(line)) inExclusion = true;
    return !inExclusion;
  });
}

/**
 * #2177: THE ONE SPELLING OF "THIS ROW HAS NO FILES, ON PURPOSE", read by the filer AND the claimer.
 *
 * #989's own words, so the clock, the filer and `row-reachability` name one category rather than three
 * spellings. It lived as a private `const` in `row-file.ts`, so the filer demanded the sentence and the
 * claimer never heard of it and told a correctly declared row to add paths it does not have. It sits
 * beside `extractRegionSection` because that is what scopes it: a regex of its own over the whole body
 * disagreed with the shared extractor both ways (the inline `Region:` form, and a `###` sub-heading that
 * ends the section everywhere else).
 */
export const NOT_A_COMMIT = /its deliverable is not a commit/i;

/**
 * #2707: A BARE ROOT-LEVEL FILE WITH NEITHER A DOT NOR A SLASH -- `CODEOWNERS`, `LICENSE`.
 * `ROOT_FILE_CANDIDATE` requires a dot-extension, so a name with none never matches it; `FENCED_PATH_ITEM`
 * requires a `/`, so a single top-level word inside a fence never matches that either. Fenced or not, a
 * name like this fell through both.
 *
 * STANDALONE, the same discipline `DIRECTORY_ITEM` and `FENCED_PATH_ITEM` carry: the WHOLE LINE, bar a
 * list bullet or backticks -- so "the fix touches CODEOWNERS" is prose, not a declaration. Deliberately
 * NOT split on `,`/`and`/`or` the way `DIRECTORY_ITEM` is: a directory's trailing `/` keeps a sentence like
 * "under `docs/`, and `scripts/` for the helper" from isolating either name, but a bare word has no such
 * marker -- "CODEOWNERS and the lane sync test" would split into exactly `CODEOWNERS` plus prose, and
 * anchoring alone cannot tell that apart from a real one-line declaration. One name per line is what #2707
 * itself asks for; a comma- or `and`-joined list of bare names is not a shape this rule takes on.
 *
 * ANCHORED TO THE TREE, `ROOT_FILE_CANDIDATE`'s own discipline: matching this shape is not enough, the
 * name must be one of `known`'s real root files, so an invented or misspelled bare word (`FOOBAR`)
 * declares nothing and this cannot turn a Region's ordinary single-word line into a false declaration.
 * No dot in the character class -- a dotted root file is `ROOT_FILE_CANDIDATE`'s to declare, not this
 * one's, so the two rules never compete over the same name.
 */
export const BARE_ROOT_ITEM = /^(?:[-*+]\s+)?`?([A-Za-z0-9][A-Za-z0-9_-]*)`?$/;

/**
 * #941: a STANDALONE directory item -- a whole line, or a whole item of a list on one line (split at `,`,
 * `;`, `and`, `or`), that is exactly one path ending in `/`, bar a list bullet or backticks. `PATH_IN_PROSE`
 * needs a file extension, so `packages/control/ansible/` never matched it and vanished: on 2026-09-11, 14 of
 * 60 open rows with a Region declared nothing at all, 12 of them for this reason -- 5 written a directory
 * per line, 7 as one line of comma-separated directories.
 *
 * STANDALONE ONLY: an item with any other word in it -- "`scripts/` for the helper" -- is prose, not a
 * declaration. The Region's prose was read as a declaration twice on 2026-09-11 (#848, #920), and a prefix
 * must not reopen that.
 *
 * ANY ROOT, not a list of them. The standalone rule is what keeps prose out; a hand-written list of roots
 * only drops the ones nobody typed. The first version listed `packages|scripts|docs|.github` and read
 * `examples/`, `data/` and `.claude/skills/` as `[]` -- #941's own defect for three of the eight roots
 * the tree tracks (worker-judge's review of #945). `region-paths.test.ts` checks every tracked root.
 */
export const DIRECTORY_ITEM = /^(?:[-*+]\s+)?`?((?:[a-z0-9][a-z0-9-]*:)?(?:[A-Za-z0-9_.-]+\/)+)`?$/;

/**
 * #999: A FENCED LINE UNDER `## Region` IS A DECLARATION, NOT PROSE TO PATTERN-MATCH.
 *
 * `PATH_IN_PROSE` requires an extension of two to four letters, so a file that has none was never SEEN --
 * not dropped with a message, never a path at all. The live instance is #911, whose subject is
 * `scripts/git-hooks/pre-push`: its Region names that file and the test beside it, and `declaredRegionFiles`
 * returned ONE entry, the test. The file the row was actually about was invisible to every consumer of the
 * Region, `fileOverlapReason` (B4) included.
 *
 * Measured on `origin/main` at `40e36ba4`: 11 tracked files under the four declarable prefixes have no
 * extension, and FOUR are the git hooks -- `pre-push`, `pre-commit`, `post-checkout`,
 * `reference-transaction`. Those are files rows change. A hook's filename is its contract with git, so
 * renaming one to suit a parser is not available: `pre-push.sh` is run by nothing.
 *
 * WHY THE FENCE, AND NOT A LOOSER `PATH_IN_PROSE`. Deleting `\.[A-Za-z]{2,4}` from that regex is the
 * obvious fix and it is the wrong one: it runs over PROSE as well, so every mention of a directory --
 * `packages/lab/src`, `docs/adr` -- would become a declared FILE, silently undoing #941/#945's prefix rule
 * in the same direction as the bug. The Region's prose has already been read as a declaration twice
 * (#848, #920). A fenced block is structured: a line inside it is something a person wrote AS a path, in
 * the section whose whole purpose is naming paths, which is the one place the guess is not a guess.
 *
 * STANDALONE, the same discipline `DIRECTORY_ITEM` carries: the whole line is one path, bar a list bullet
 * or backticks. `scripts/git-hooks/pre-push and the test beside it` is prose that happens to sit in a
 * fence, and it declares nothing here.
 *
 * A `/` IS REQUIRED, which is what keeps this from reading any fenced word as a path. A root-level file
 * has none, and needs none: #975's `ROOT_FILE_CANDIDATE` already declares those, ANCHORED to the tree.
 * These are deliberately NOT anchored -- a row routinely declares a file it is about to CREATE (#911's own
 * test file did not exist when its Region was written), and a rule that reads the tree would refuse
 * exactly the new files a Region exists to reserve.
 */
export const FENCE_LINE = /^\s*(?:```|~~~)/;
