/**
 * The open pull requests of each declared code repository, read the way the row-claim overlap rule compares them: their changed files, the rows
 * they declare they close, and whether a hold keeps them from merging. One call per repository, with a short file list paged and a held one's blocker read lazily.
 */
import { REPO } from "../project/project-identity.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { extractClosesDeclaration, closesReferences } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { holdersOf } from "../pulls/pr-hold-state.ts";
import type { OpenPullFiles } from "../plugins/contracts/code-host-rows-facts.types.ts";
import { lookupBlockedByEdge } from "./blocked-by-edge-rule.ts";
import { attempt } from "../lib/attempt.ts";

/** The tracker the project's own rows live in: the first entry, which the empty key names (ADR 0040, decision 2). */
const primaryTrackerRepo = () => homeProjectDeclaration().tracker[0].repo;

/**
 * Every OTHER open PR and its changed files, in ONE bulk call -- `gh pr list --json files` returns every
 * open PR's diff in a single round trip, so this never loops per PR the way a naive port of `gh pr view
 * <n> --json files` would. `null` on a failed lookup.
 *
 * The same call also reads each PR's `changedFiles`, and a list shorter than it is paged through REST, which
 * returns every file. Only a short PR costs that extra call.
 *
 * And `body`, for the same reason -- ANOTHER FIELD ON THE CALL ALREADY BEING MADE, never another call. It
 * is what tells a row's own pull request from a competitor for its files.
 *
 * A layer repository's pull requests hold files a row's Region can name, so every declared code repository is read. THAT CALL IS MADE ONCE PER DECLARED CODE REPOSITORY (`repos`, default `.agent-org/project.json`'s `code`), the first's entries
 * first. A claim's whole B4 read is therefore `1 + (repositories)` `gh` calls -- the row's own Region and one `pr list` each -- plus
 * one REST page per pull request whose list came back short and one `blockedBy` read per held pull request that overlaps. `trackerRepo` is whose rows a body's `Closes` is read against (see {@link declaredClosedRows}).
 *
 *
 * And `labels`, on that same call, for whether the PR is held.
 *
 * A HELD PR ALSO CARRIES `blockersOf`, lazy and over this same `run`, so every caller of the rule that got its PRs
 * from here can ask the one question the exclusion needs and no caller has to remember to pass it. It is CALLED only
 * for a held PR that overlaps (`fileOverlapReason`); merely carrying it costs nothing.
 *
 * And `headRefName`, on that same call, as `branch` -- what `--adopt` matches its own PR by.
 *
 * @param given the reader's runner and log, the repositories read, and the tracker
 * @param given.run the `gh` runner
 * @param given.log where a failed read is said
 * @param given.repos the repositories to read, each with its key; the first's are read first
 * @param given.trackerRepo the tracker whose rows a body's `Closes` is read against
 */
export function lookupOpenPrFiles({ run = gh, log = (line) => process.stderr.write(`${line}\n`),
  repos = homeProjectDeclaration().code, trackerRepo = primaryTrackerRepo() }: {
        run?: (args: string[]) => string; log?: (line: string) => void;
        repos?: readonly { key: string; repo: string; }[]; trackerRepo?: string;
    } = {}): {
    number: number; files: string[]; changedFiles: number; closes: number[]; held: boolean; branch?: string;
    blockersOf?: (row: number) => number[] | null;
}[] | null {
  return lookup(() => openPrsOfEach(repos, { run, log, trackerRepo }));
}

/**
 * Every repository's open pull requests, read in order, or `null` at the first repository whose read failed: the repositories after it are not read. A repository that cannot be read makes the whole read `null`, so a second repository that fails is never a quiet pass.
 * @param repos the repositories, each with its key
 * @param deps the reader, the log and the tracker repository `openPrsOf` takes
 */
function openPrsOfEach(repos: readonly { key: string; repo: string; }[], deps: Parameters<typeof openPrsOf>[1]): NonNullable<ReturnType<typeof openPrsOf>> | null {
  const [first, ...rest] = repos;
  if (first === undefined) return [];
  const prs = openPrsOf(first, deps);
  if (prs === null) return null;
  const others = openPrsOfEach(rest, deps);
  return others === null ? null : [...prs, ...others];
}

/**
 * ONE REPOSITORY'S OPEN PULL REQUESTS, in the shape `fileOverlapReason` reads. A failed read is said aloud WITH the repository
 * and is `null`, so the caller makes the whole read `null` -- INCONCLUSIVE -- and the line says which repository it was:
 * with two, "the open pull requests could not be read" no longer says which half a person should go and look at.
 * The first repository's entries keep their shape, with no `repo` or `repoKey`, so every reader written for one repository sees what it always saw. `gh pr list` caps each PR's file list at 100 without saying so, so a short list is paged through REST.
 *
 * @param given the repository's key and its `owner/repo`
 * @param given.key the repository's key, empty for the first
 * @param given.repo the repository's `owner/repo`
 * @param deps the reader, the log and the tracker repository
 * @param deps.run the `gh` runner
 * @param deps.log where a failed read is said
 * @param deps.trackerRepo the tracker whose rows a body's `Closes` is read against
 */
function openPrsOf({ key, repo }: { key: string; repo: string; }, { run, log, trackerRepo }: { run: (args: string[]) => string; log: (line: string) => void; trackerRepo: string; }) {
  const read = attempt((): OpenPullFiles[] => rows().openPullsWithFilesOf({ repo, run }));
  if (!read.ok) {
    log(`row-claim: could not read ${repo}'s open pull requests (${String((read.error as Error).message).split("\n")[0]}) `
      + "-- B4 is INCONCLUSIVE, never \"no overlap\" (#2617).");
    return null;
  }
  return read.value.map((pr) => openPrEntryOf(pr, { key, repo, run, log, trackerRepo }));
}

function openPrEntryOf(pr: OpenPullFiles, { key, repo, run, log, trackerRepo }: { key: string; repo: string; run: (args: string[]) => string; log: (line: string) => void; trackerRepo: string; }) {
  const listed = pr.files.map((f) => f.path);
  const files = listed.length < pr.changedFiles ? pagedPrFiles(pr.number, listed, { run, log, repo }) : listed;
  const held = holdersOf((pr.labels ?? []).map((label) => label.name)).length > 0;
  const entry = { number: pr.number, files, changedFiles: pr.changedFiles,
    closes: declaredClosedRows(pr.body, { prRepo: repo, trackerRepo }), held,
    ...(pr.headRefName ? { branch: pr.headRefName } : {}) };
  const located = key === "" ? entry : { ...entry, repo, repoKey: key };
  return held ? { ...located, blockersOf: lookupBlockersOf({ run, repo: trackerRepo }) } : located;
}

/**
 * THE ROWS A PULL REQUEST DECLARES IT CLOSES, as numbers -- `[]` for a body that declares nothing,
 * a `Closes: none` opt-out, or a malformed one. NO SECOND PARSER: `extractClosesDeclaration` is B7's own,
 * and a divergence between what B4 excludes and what the merge gate reads is exactly the drift that would
 * let a PR be its own row here and somebody else's row there.
 *
 * ONLY THE ROWS OF `trackerRepo`. A bare `#7` names an issue of the PULL REQUEST'S OWN repository (`prRepo`) and
 * `owner/repo#7` names that repository's, so a pull request of a layer repository that says `Closes #7` closes ITS #7 -- not the
 * tracker's row 7 -- and must not be excused from a claim on that row. Both default to the project's first, so a body that names
 * no repository, read for the first repository, returns what it always did.
 *
 *
 * @param body the pull request's body, whose `Closes` declaration is read
 * @param given the repository the body is on, and the tracker whose rows are asked about
 * @param given.prRepo the repository the body is on: a bare `#7` names an issue of it
 * @param given.trackerRepo the tracker whose rows are asked about; a `Closes #7` of another repository is not its row 7
 */
export function declaredClosedRows(body: string | null | undefined, { prRepo = REPO, trackerRepo = primaryTrackerRepo() }: { prRepo?: string; trackerRepo?: string; } = {}): number[] {
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind !== "closes") return [];
  return closesReferences(declaration)
    .filter((reference) => (reference.repo ?? prRepo) === trackerRepo)
    .map((reference) => reference.number);
}

/**
 * EVERY FILE OF ONE PR, THROUGH REST's PAGES. A failure here keeps the short list and says so: letting it throw
 * would make `lookup` return null for the whole read, and a null read skips B4 entirely.
 * The short list then reaches the rule, which refuses it as not comparable.
 *
 * @param number the pull request's number
 * @param listed the files the short list holds
 * @param given the reader, the log and the repository
 * @param given.run the `gh` runner
 * @param given.log where a failed page is said
 * @param given.repo the repository the pull request is in
 */
function pagedPrFiles(number: number, listed: string[], { run, log, repo }: { run: (args: string[]) => string; log: (line: string) => void; repo: string; }): string[] {
  try {
    return rows().pullFilePathsOf({ repo, number, run });
  } catch (error) {
    log(`row-claim: could not page #${number}'s files past ${listed.length} (${(error as Error).message}) `
      + "-- B4 will refuse it as not comparable (#1419).");
    return listed;
  }
}

/**
 * THE ROWS BLOCKING A GIVEN ROW, read from GitHub's own `blockedBy` edge, for a caller that holds no
 * rows of its own (the claim, `check`, the spawn filter, all of which reach it through `lookupOpenPrFiles`). One
 * `gh issue view` per call, and `fileOverlapReason` makes a call only for a held PR that overlaps. `null` on a
 * failed lookup, which the rule reads as "not excluded". The gate does not use this: it already holds `blockedBy`
 * for every open row.
 *
 * `repo` is the TRACKER whose rows are asked about (default the first).
 *
 * @param given the runner and the tracker repository
 * @param given.run the `gh` runner
 * @param given.repo the tracker whose rows are asked about
 */
export function lookupBlockersOf({ run = gh, repo = REPO }: { run?: typeof gh; repo?: string; } = {}): (row: number) => number[] | null {
  return (row) => {
    const read = lookupBlockedByEdge(row, { run, repo });
    return read === null ? null : (read.blockedBy?.nodes ?? []).map((n) => Number(n.number));
  };
}
