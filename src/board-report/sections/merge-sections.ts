/**
 * The report's sections on what reached `main`: the merges, what is not yet pushed, and commits authored by a stranger.
 */

import { git } from "../../board/board-data.ts";
import type { ReportFacts } from "../edition-facts.types.ts";

/**
 * The push state is always printed, including when it is zero, because a state that shows only when it is interesting cannot be told from a check that did not run.
 * A zero is 0 by construction on a GitHub runner, which has only what was pushed, so it shows the runner cannot tell whether anything is unpushed. The rule that replaces it is that all work is pushed, and the dispatcher's branch count is what would contradict it.
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function whatMerged(editionFacts: Pick<ReportFacts, "merges" | "unpushed" | "since">, lines: string[]) {
  const { merges, unpushed, since } = editionFacts;
  lines.push("## What merged", `**${merges.length}** merge${merges.length === 1 ? "" : "s"} to \`main\` since \`${since}\`, read `
    + "from `git log main --merges`, not from GitHub. **The window is stated because two correct counts "
    + "over different windows read as a disagreement** — measured on this report's first edition, where a "
    + "peer's 17 (since 09:00) and this script's 42 (since midnight) were both right.",
    "", unpushedStatement(unpushed), "");
}

function unpushedStatement(unpushed: number | null): string {
  if (unpushed === null) {
    return "**`origin/main` could not be compared** — no such ref in this checkout. Reported as unknown "
      + "rather than as zero: \"nothing is waiting to push\" and \"we could not ask\" are different answers.";
  }
  if (unpushed === 0) return levelStatement();
  return `**${unpushed} commit${unpushed === 1 ? "" : "s"} are on local \`main\` and not on `
    + `\`origin/main\`.** A flat \`origin/main\` on GitHub is therefore a HOLD, not a stall — anything `
    + "read from GitHub's default branch today is behind the work.";
}

function levelStatement(): string {
  return "All work is on GitHub: `main` and `origin/main` are level "
    + `(\`${git(["rev-parse", "--short", "main"])}\`), checked. **This report cannot itself detect an `
    + "unpushed local branch** — it runs from GitHub, which has only what was pushed — so this line "
    + "records the rule rather than proving it. A branch found unpushed by the dispatcher's count "
    + "appears here as an exception.";
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function authorship(editionFacts: Pick<ReportFacts, "strays">, lines: string[]) {
  const { strays } = editionFacts;
  if (strays.length > 0) lines.push(...authorshipLines(strays));
}

function authorshipLines(strays: ReportFacts["strays"]): string[] {
  return [
    "## Commit authorship — a known defect, not a discovery",
    `${strays.length} commit${strays.length === 1 ? "" : "s"} in this window are authored by an `
      + `address that is not the repository owner's: ${[...new Set(strays.map((s) => s.email))].join(", ")}.`,
    "",
    AUTHORSHIP_CAUSE,
    "",
  ];
}

const AUTHORSHIP_CAUSE = "Cause, measured: a test spawned git with `cwd: tmpdir` but no sanitised `env`, and under the "
  + "pre-push hook `GIT_DIR` beats `cwd`, so it wrote its identity into the real config. **cwd is not "
  + "isolation for a git subprocess.** Decision on record: history stays — no force-push while agents "
  + "hold branches off `main`. Tracked as an issue; the fix that matters is the discovery test over "
  + "every git-shelling test, not the config unset.";
