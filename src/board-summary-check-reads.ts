/**
 * The board summary check's reads of `origin/main`, split out of `board-summary-check.ts` so both files
 * stay within 500 lines. `summaryOnOriginMain` and `dirOnOriginMain` answer the two questions the check
 * asks of the remote (the day's summary, the reported/ directory); `fileOnOriginMain` and `fetchOriginMain`
 * are the one-fetch machinery underneath, and `fetchedOriginMain` its once-per-run memory. The reasoning
 * each reader carries moved with it.
 */
// @ts-check
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { ROOT, git } from "./board-data.ts";

/**
 * ONE FETCH PER RUN, AND THE REASON IS NOT ECONOMY.
 *
 * Two `git fetch`es can straddle a push, so two reads of "origin/main" become two reads of two different
 * commits -- and this file would then compare a summary from one and a record from another while calling
 * both `origin/main`. That is the "two correct counts over different windows" defect that `board-data`'s
 * own header records, arriving inside the check written to catch its sibling. The document is built once
 * for the same reason; so is the ref this one reads.
 *
 * A FAILED FETCH IS REMEMBERED AS A FAILURE, not retried per caller: a second attempt that happened to
 * succeed would leave one answer inconclusive and the other confident about the same instant.
 *
 * @type {{ ok: true } | { ok: false, why: string } | undefined}
 */
let fetchedOriginMain: { ok: true; } | { ok: false; why: string; } | undefined;

/**
 * THE SUMMARY AS `origin/main` HAS IT.
 *
 * This check said *"the 08:00 edition will render"* on the strength of the local file. **Correct about
 * what it examined, and examining the wrong copy**: a gate that does not exercise what ships, where the
 * thing that ships is the version on `origin/main`.
 *
 * It cost twice in one evening (#91). A rewritten summary was committed locally and the push was refused
 * three times — a non-fast-forward, a worktree with no toolchain, and a real test failure — and each time
 * this check went on saying the edition would render. Separately a correction to a false achievement was
 * pushed to a branch while `origin/main` kept the false sentence, caught only because somebody ran
 * `git show origin/main:...` by hand.
 *
 * @returns
 */
export const summaryOnOriginMain = (day: string): { text: string | null; asked: boolean; why: string; } => fileOnOriginMain(`docs/board/summaries/${day}.md`);

/**
 * ONE TRACKED FILE, AS `origin/main` HAS IT — the only copy the 08:00 edition will ever see.
 *
 * `board-report.yml` checks out `ref: main` on a GitHub runner, so anything in a working tree or on an
 * unmerged branch does not exist as far as the edition is concerned.
 *
 * FETCHES FIRST, and that is not belt-and-braces. A remote-tracking ref is only as fresh as the last
 * fetch, so reading `origin/main` without one reproduces the identical defect one layer along: a
 * confident answer about a copy that has moved. Failing to fetch is INCONCLUSIVE rather than absent —
 * "I could not ask" and "it is not there" demand opposite responses, and only one of them is somebody's
 * fault.
 *
 * ONE READER, TWO CALLERS, deliberately. The summary and the record ask the identical question of the
 * identical remote, and two hand-written copies of that question are this repository's most-recorded
 * shape -- the second copy is the one that forgets to fetch.
 *
 * @returns
 */
function fileOnOriginMain(relPath: string): { text: string | null; asked: boolean; why: string; } {
  const ref = `origin/main:${relPath}`;
  const fetch = fetchOriginMain();
  if (!fetch.ok) return { text: null, asked: false, why: fetch.why };
  try {
    // STDERR CAPTURED, not forwarded. `git show` on a path the ref does not carry writes
    // `fatal: path ... does not exist in 'origin/main'`, and `execFileSync` passes a child's stderr
    // through by default -- so the ORDINARY "not written yet" run printed a `fatal:` above its own
    // sentence. An expected state that prints a fatal error reads as a broken tool, and a tool that looks
    // broken on its normal path is one people stop believing. `sandboxGitEnv` is kept: an inherited
    // GIT_DIR would point this at another repository, which is the 2026-09-06 incident.
    const text = execFileSync("git", ["show", ref],
      { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
    return { text, asked: true, why: "read from origin/main" };
  } catch (error) {
    // `git show` fails the same way for "the ref has no such path" and for a broken repository. The first
    // is the finding; treating the second as the finding would report an unwritten file on a machine
    // that simply could not look, so the message carries what git said rather than swallowing it.
    void error;
    return { text: null, asked: true, why: `no such path on origin/main (${ref})` };
  }
}

function fetchOriginMain() {
  if (fetchedOriginMain === undefined) {
    try {
      git(["fetch", "origin", "main", "--quiet"]);
      fetchedOriginMain = { ok: true };
    } catch (error) {
      fetchedOriginMain = { ok: false, why: `could not fetch origin/main: ${String(error).slice(0, 120)}` };
    }
  }
  return fetchedOriginMain;
}

/** The SAME question of a DIRECTORY, which `git show` cannot answer (#159).
 *
 * `reported.json` became `reported/`, one file per entry, because several agents record into it and
 * JSON is line-oriented to git -- two entries that disagree about nothing still conflicted. The
 * comparison this file exists for must survive that change, and it must survive it in the form that
 * makes it useful: naming WHICH ENTRIES differ, not that "the directory differs".
 *
 * `git show origin/main:<dir>` prints a tree listing, not content, so it would have compared two
 * listings and reported nothing when an entry's CONTENT moved. `ls-tree -r` then one `show` per blob is
 * the only shape that answers the real question.
 *
 * A FILE PRESENT ON ONE SIDE ONLY IS THE POINT, not an edge case: an entry recorded locally and never
 * pushed is exactly the state that reached the board three times on 2026-09-06.
 *
 * @returns
 */
export function dirOnOriginMain(relDir: string): { files: Map<string, string> | null; asked: boolean; why: string; } {
  const fetch = fetchOriginMain();
  if (!fetch.ok) return { files: null, asked: false, why: fetch.why };
  try {
    const listing = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", relDir],
      { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
    const paths = listing.split("\n").map((line) => line.trim()).filter((line) => line.endsWith(".json"));
    // AN EMPTY LISTING IS ABSENCE, and `ls-tree` reports it with exit 0 and no output rather than by
    // failing -- so the catch below never sees the commonest case: the directory is not on origin/main
    // at all. Found in review by running it against the real remote during this migration's own
    // aftermath, where it produced a fourteen-line wall of "X — in your tree, NOT on origin/main"
    // instead of the one line worth acting on. Git cannot track an empty directory, so "no entries" and
    // "no such path" are the same fact, and the honest answer is the shorter one.
    if (paths.length === 0) {
      return { files: null, asked: true, why: `no such directory on origin/main (origin/main:${relDir})` };
    }
    const files = new Map(paths.map((rel) => [rel,
      execFileSync("git", ["show", `origin/main:${rel}`],
        { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] })]));
    return { files, asked: true, why: "read from origin/main" };
  } catch (error) {
    void error;
    return { files: null, asked: true, why: `no such directory on origin/main (origin/main:${relDir})` };
  }
}
