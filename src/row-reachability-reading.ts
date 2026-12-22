/**
 * Split out of `src/row-reachability.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: SYMBOL_IN_PROSE, contendedVerdict, heldRefsSummary, heldRegionsFor, prMap, prStateMap, unreadRegionNote, unsearchedPopulationNote. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "./project-identity.ts";
import { rows } from "./plugins/rows.ts";

/**
 * IDENTIFIERS THE ROW IS ABOUT — the subject, as opposed to the region.
 *
 * A row names its subject in backticks: `dirOnOriginMain`, `RULE_CRITERIA`, `stalenessReason`. Only
 * multi-word-cased tokens are taken (camelCase or SCREAMING_SNAKE), because a lowercase backticked word
 * is far more often prose (`ready`, `main`, `git show`) than a symbol, and a check that treats every
 * quoted word as a subject reports every row blocked and is then ignored.
 */
export const SYMBOL_IN_PROSE = /`([a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]+_[A-Z0-9_]+)`/g;

/**
 * THE STATE OF THE PR ON A BLOCKING REF, because "wait" and "nobody is coming" are different instructions.
 *
 * Measured 2026-09-07: #171's subject lives on `agent/identify-input-purpose-79`, whose PR **#89 is
 * CLOSED** — the work moved elsewhere and that branch will never merge. #186's lives on
 * `pm/reported-directory-159`, whose **PR #172 is OPEN**. Reported identically before this, and they are
 * not the same situation: a row blocked behind an abandoned branch is arguably not blocked at all, it is
 * a row whose subject nobody is currently building, which is a decision for a person rather than a wait.
 *
 * IT DOES NOT CHASE THE SUCCESSOR. Nothing links that branch to the row that replaced it except prose,
 * and inferring it would be the coarse guess this tool deliberately keeps away from its own verdict.
 * Report the state; let the reader draw the line.
 *
 * A ref with no PR at all is not an error — plenty of branches never open one — so it reports `no PR`
 * rather than failing, and an unreadable answer says so instead of implying `none`.
 */
/**
 * ONE LISTING, NOT ONE CALL PER REF — with a per-ref fallback so a truncated page cannot lie.
 *
 * The region half can name a dozen branches for one file (`ci.yml` currently has six), and a `gh` call
 * each would make the tool slow enough that people stop running it before dispatching, which is the
 * failure `row-claim` exists to prevent. So the map is built once.
 *
 * BUT A BOUNDED LISTING IS THE DEFECT THIS SESSION HAS CORRECTED MOST: a page that stops short would
 * report a real PR as `no PR`, which is the *worse* direction here — it turns "wait for it" into
 * "nobody is coming". So a ref MISSING from the map is not answered from the map; it falls through to
 * the authoritative per-ref query. Truncation then costs an extra call and never a wrong answer.
 */
let prMap: Map<string, string[]> | undefined;

export function prStateMap() {
  if (prMap) return prMap;
  prMap = new Map();
  try {
    for (const pr of rows().pullStatesOf({ repo: REPO, limit: 400 })) {
      const key = pr.headRefName;
      prMap.set(key, [...(prMap.get(key) ?? []), `PR #${pr.number} ${pr.state}`]);
    }
  } catch {
    // An unreadable listing leaves the map EMPTY, so every ref falls through to its own query rather
    // than being reported as `no PR` on the strength of a call that failed.
  }
  return prMap;
}

/**
 * #1054: THE CONTENTION HALF, ON ITS OWN.
 *
 * Pulled out of `subjectAndRegionFacts` when that function went past the 90-physical-line ceiling, which
 * is the lint rule naming something true: the two halves ask different questions of different
 * populations, and reading one no longer means reading past the other.
 * @returns
 */
export function heldRegionsFor({ present, refs, run, stateOf }: {
        present: string[]; refs: string[]; run: (args: string[]) => string;
        stateOf: (ref: string) => string;
    }): { path: string; refs: string[]; openPrs: string[]; }[] {
  // BOTH DIFFS, AND EACH ALONE GIVES A WRONG ANSWER. This tool produced both wrong answers in turn, on
  // its first two runs, which is why the conjunction is spelled out rather than assumed.
  //
  //   THREE-DOT `origin/main...<ref>` -- what the ref changed since the MERGE BASE. Stays non-empty for
  //     work already on `main` under a different sha (a squash, a cherry-pick, a re-resolved merge), so
  //     it reported a branch that merged hours earlier as holding a region. That is the fourth state --
  //     content-merged is neither "unmerged" nor "absent" -- which this session corrected in three other
  //     people's claims tonight and then committed here, in the tool written to compute it.
  //
  //   TWO-DOT `origin/main <ref>` -- how the blobs DIFFER, in either direction. Non-empty for any branch
  //     merely BEHIND `main`, because `main` has moved on. That reported EIGHTY-FIVE branches as holding
  //     one file, which is not a report anyone reads.
  //
  // A ref genuinely holds a path when it has changed that path since the merge base AND the result still
  // differs from `main`: its own work, not yet landed. Neither condition is sufficient; the pair is.
  const heldRegions: { path: string; refs: string[]; openPrs: string[]; }[] = [];
  /** @param range @param {string} path */
  const changed = (range: string[], path: string) => {
    try {
      return run(["diff", "--numstat", ...range, "--", path]).trim().length > 0;
    } catch { return false; }
  };
  for (const path of present) {
    const holders = refs.filter((ref) => changed([`origin/main...${ref}`], path)
      && changed(["origin/main", ref], path));
    // THE SAME FACT THE SUBJECT HALF ALREADY REPORTS. `(PR #89 CLOSED)`, `(PR #172 OPEN)` and `(no PR)`
    // are three different messages: nobody is coming, wait for it, and somebody's unproposed work. The
    // fifth state was solved for the subject half in #208 and not carried across, so the two halves of
    // one tool said different amounts about the same branch -- and a reader takes an undecorated
    // `REGION HELD` as "wait for that to land" even when the branch is dead.
    // A MERGED BRANCH CANNOT HOLD A REGION AGAINST YOU, and neither git diff can tell that on its own.
    // A SQUASH merge leaves the branch's commits off `main`, so three-dot stays non-empty, and `main`
    // has moved on, so two-dot does too -- the pair I added to defeat the fourth state does not defeat
    // this form of it. Measured: `agent/changeset-packed-check-132 (PR #151 MERGED)` was reported as
    // holding `ci.yml`. The PR state is the authoritative record git cannot reconstruct.
    //
    // THE FAILURE MODE THIS ACCEPTS, named rather than hidden: a branch that was merged and then REUSED
    // for new commits is dropped here, and it does genuinely hold. That is rare, and the alternative --
    // listing every squash-merged branch for ever -- is the eighty-five-branch report nobody reads.
    const live = holders.map((ref) => ({ ref, state: stateOf(ref) }))
      .filter(({ state }) => !/\bMERGED\b/.test(state));
    if (live.length > 0) {
      heldRegions.push({ path, refs: heldRefsSummary(live),
        openPrs: live.filter(({ state }) => /\bOPEN\b/.test(state)).map(({ ref }) => ref) });
    }
  }
  return heldRegions;
}

/**
 * #1054: EVERY OPEN PR BY NAME, THE REST BY COUNT AND STATE.
 *
 * A file-shaped Region names one or two holders. A DIRECTORY-shaped one names twelve, most of them dead
 * branches and closed PRs, and this file's own header already records what happens then: "EIGHTY-FIVE
 * branches as holding one file, which is not a report anyone reads." Teaching the region half to see
 * directory prefixes is what made that reachable, so the summary ships with it rather than after it.
 *
 * THE SPLIT IS BY WHAT THE READER WILL DO ABOUT IT, not by how many fit on a line. An OPEN PR is the one
 * B4 refuses a claim over, so every one is named. A closed PR or an unproposed branch is a merge cost,
 * and a merge cost is a number.
 *
 * IT IS NOT A TRUNCATION. The count is stated, the states behind it are stated, and nothing is dropped
 * silently -- a list cut to fit reads as a complete list, which is the failure this repo has recorded
 * against `tail` and `head` more than once.
 * @returns
 */
export function heldRefsSummary(live: { ref: string; state: string; }[]): string[] {
  const open = live.filter(({ state }) => /\bOPEN\b/.test(state));
  const rest = live.filter(({ state }) => !/\bOPEN\b/.test(state));
  const named = open.map(({ ref, state }) => `${ref} (${state})`);
  if (rest.length === 0) return named;
  const closed = rest.filter(({ state }) => /\bCLOSED\b/.test(state)).length;
  const unproposed = rest.length - closed;
  const parts = [];
  if (unproposed > 0) parts.push(`${unproposed} with no PR`);
  if (closed > 0) parts.push(`${closed} whose PR is CLOSED`);
  // The two readings need two sentences. With an open PR named, the rest are "and N more"; with none, a
  // dangling "and N more" reads as a continuation of a list that was never printed.
  const tail = `${rest.length} branch(es) (${parts.join(", ")}) -- a merge cost, nobody to wait for`;
  return named.length > 0 ? [...named, `and ${tail}`] : [tail];
}

/**
 * #1054: "A MERGE COST, NOT A BLOCKER" IS TRUE OF A DEAD BRANCH AND FALSE OF AN OPEN PR.
 *
 * The old line said it of both. A closed PR or an unproposed branch is exactly a merge cost -- nobody is
 * coming, you resolve it once. An OPEN PR is the thing B4 refuses a claim over: `row-claim claim` will
 * not let this row start while that PR is open, and telling a reader it is merely a merge cost sends them
 * to a refusal they were just assured would not happen.
 *
 * This still does not RUN B4 -- it cannot, from here -- so it names the rule and what it will say rather
 * than pretending to have applied it.
 * @returns
 */
export function contendedVerdict(row: number, heldRegions: { path: string; refs: string[]; openPrs?: string[]; }[]): string[] {
  const contested = heldRegions.filter(({ openPrs }) => (openPrs ?? []).length > 0);
  if (contested.length === 0) {
    return [`#${row} is STARTABLE -- its subject is on \`main\`.`,
      "  The contention above is a merge cost, not a blocker: no OPEN pull request is in its region."];
  }
  const paths = contested.map(({ path }) => `\`${path}\``).join(", ");
  return [`#${row}'s subject is on \`main\`, but ${paths} ${contested.length === 1 ? "is" : "are"} held `
    + "by an OPEN pull request.",
  "  EXPECT `row-claim claim` TO REFUSE THIS. B4 -- no two open pull requests touch the same file -- is",
  "  PREDICTED here from the OPEN PR above, and RUN by `row-claim check`, which prints its own refusal",
  "  below this block (#1063). Run standalone, this script gives you the prediction and not the rule.",
  "  Sequence with that PR's author. Narrowing the Region to route around it is not a remedy."];
}

/**
 * #1054: A CONTENTION ANSWER WITH NO POPULATION BEHIND IT, SAID RATHER THAN PRINTED AS CLEAN.
 *
 * The same shape as `unsearchedPopulationNote` above, one population along. "No unmerged branch is in its
 * region" is a claim about a set, and it is true and worthless when the set is empty -- which happened
 * every time a row declared its Region as a bare directory, because the extractor this file used could
 * not see one.
 *
 * `null` means the body has NO Region section at all, which is a different sentence again: nothing was
 * declared, so nothing was skipped.
 *
 * #2177: THREE STATES, THREE SENTENCES. A row that DECLARED `its deliverable is not a commit` has an empty
 * region set as its ANSWER, not a gap: nothing holds its region because nothing can. Telling its claimant
 * to "check the section names files" sends them to add paths that do not exist, which `row-file` would
 * then reserve under B4 for a row that changes nothing. The declaration is the one `row-file` demands,
 * read through the same `declaresNoCommit`.
 * @param region the number or literal
 * @param [declaredNoCommit] @returns {string[]}
 * @param declaredNoCommit.declaredNoCommit the boolean
 */
export function unreadRegionNote(region: number | null | undefined, { declaredNoCommit = false }: { declaredNoCommit?: boolean; } = {}): string[] {
  if (region === null || region === undefined) {
    return ["  NOTE: this row declares no `## Region` section, so the region half asked nothing. The "
      + "symbol verdict above stands on its own."];
  }
  if (region > 0) return [];
  if (declaredNoCommit) {
    return ["  NOTE: this row's `## Region` declares `its deliverable is not a commit`, so it holds no files and "
      + "no branch can be in its region. That is the answer, not a gap: there is nothing to add and nothing "
      + "to wait for on the region half."];
  }
  return ["  NOTE: this row's `## Region` section yielded NO path this could read, so the region half "
    + "searched an empty set. Check the section names files or directories (a directory ends in `/`); "
    + "until it does, read the region line as \"not asked\" rather than as \"clear\"."];
}

/**
 * #772: ZERO REFS IS A NARROWER ANSWER, NOT A CLEANER ONE.
 *
 * `unmergedRefs()` reads what this checkout has FETCHED, not what the remote holds, so a fresh clone
 * searches nothing: every symbol comes back carried by nobody and every region unheld. The verdict is
 * still the honest one available here — what it must not do is read like a search that happened.
 * @param refs @returns {string[]}
 */
export function unsearchedPopulationNote(refs: number): string[] {
  if (refs > 0) return [];
  return ["  NOTE: this checkout has fetched NO unmerged remote branches, so the subject and region "
    + "searches had nothing to look at. `git fetch origin` and ask again for an answer with a population "
    + "behind it."];
}
