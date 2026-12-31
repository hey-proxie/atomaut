/**
 * The line shapes that declare a path inside a Region: a root-level file, a standalone directory, a bare root name, and a path on a line of a fence. Each is a pattern with no reads of git or the tree; the rule that anchors a match is stated beside it.
 */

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
 * declaration. Two things may stand beside the folder (HEY-393): a closing full stop, and before it a lead-in that
 * ends in a colon and a space and holds no backtick ("so this names it: "). {@link NEGATED_LEAD_IN} takes the
 * lead-ins that say the opposite. The Region's prose was read as a declaration twice on 2026-09-11 (#848, #920), and a prefix
 * must not reopen that.
 *
 * ANY ROOT, not a list of them. The standalone rule is what keeps prose out; a hand-written list of roots
 * only drops the ones nobody typed. The first version listed `packages|scripts|docs|.github` and read
 * `examples/`, `data/` and `.claude/skills/` as `[]` -- #941's own defect for three of the eight roots
 * the tree tracks (worker-judge's review of #945). `region-paths.test.ts` checks every tracked root.
 */
export const DIRECTORY_ITEM = /^(?:[-*+]\s+)?(?:[^`]*:\s+)?`?((?:[a-z0-9][a-z0-9.-]*:)?(?:[A-Za-z0-9_.-]+\/)+)`?\.?$/;

/** A lead-in that says the folders after it are NOT this work's ("Not touched: "), bold or not. Neither it nor any item after it on its line declares a folder. */
export const NEGATED_LEAD_IN = /^[^`]*(?:(?<![\w-])(?:not|never|no|except|without|outside|excluding|excluded|unchanged|untouched|out of)(?![\w-])|n['’]t(?![\w-]))[^`]*:(?:\*\*|__)?\s/i;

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
/**
 * An item may name another repository by its declared key, as in `nvda-worker:src/x.ts`; a bare path belongs to the project's first repository. The prefix needs a `/` or a `.` after the colon, so a fenced `npm:test` is not a path.
 * A trailing parenthetical such as `(new)` is a note, not part of the path, and nothing else may follow the path; prose still declares nothing.
 */
export const FENCED_PATH_ITEM = /^(?:[-*+]\s+)?`?((?:[a-z0-9][a-z0-9.-]*:(?=[^:]*[/.])[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*|[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+))`?(?:\s+\([^()]*\))?$/;

