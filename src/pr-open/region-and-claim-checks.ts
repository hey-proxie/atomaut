/**
 * The Region check (#2417) that `pr-open` runs before a body is sent: the diff against the Regions of the rows the body closes, and the refusal or note it gives.
 * Reading those rows, which repository this is and the other half of a spanning row are in `region-and-claim-checks/`, with the claimed-row check (agent-org#744).
 */
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { outsideRegionDeclarations, regionPassLine, regionRefusalText, standingAgainstRegion } from "../pulls/pr-open-region.ts";
import { readTreeRoot } from "../region-paths/tree-root.ts";
import { EXIT_NOTHING_SENT } from "./exit-codes.ts";
import { defaultGit } from "./git-and-row-reads.ts";
import type { CommandRead } from "./index.types.ts";
import { flagAfter, messageOf } from "./invocation-arguments.ts";
import type { ChangedFiles, ClosedRowsDependencies, DiffRegionDependencies, OutsideFacts, RegionDependencies, RegionFailure, RegionStepDependencies, RegionVerdict } from "./region-and-claim-checks.types.ts";
import { bareClosesRefusal, repositoryFlagHint, treeKeyOf } from "./region-and-claim-checks/checkout-repository.ts";
import { readRegions, referenceName } from "./region-and-claim-checks/closed-row-regions.ts";
import { otherHalfRefusal } from "./region-and-claim-checks/other-half-open.ts";

/**
 * #2417: `checkRegion` in `main`'s terms: prints its note, or its refusal, and returns the exit code only for a refusal.
 * OFF when no `rowBody` is wired, which is every direct caller of `main` and none of the shipped CLI: the entry block
 * passes the real reader (#1352's `launchGate` is placed the same way, and `pr-open-region.test.ts` pins the wiring).
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the seams the Region check reads
 * @param dependencies.git runs one git command
 * @param dependencies.rowBody reads a row's body from GitHub
 * @param dependencies.rootFiles the repository's root files, when a test injects them
 * @param dependencies.code the project's code repositories
 * @param dependencies.openPulls lists a repository's open pull requests
 * @param dependencies.out prints a note
 * @param dependencies.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function regionStep(body: string, rest: string[], { git, rowBody, rootFiles, code, openPulls, out, err }: RegionStepDependencies): number | null {
  if (!rowBody) return null;
  const region = checkRegion(body, rest, { git, rowBody, rootFiles, code, openPulls });
  if (region.refusal) {
    err(`${region.refusal}\n`);
    return EXIT_NOTHING_SENT;
  }
  if (region.note) out(`${region.note}\n`);
  return null;
}

/**
 * The one refusal of {@link checkRegion} that reads no diff, a bare `Closes #N` in another repository (#2995), printed and returned as the exit code. A merged or closed pull request is still asked it (HEY-543).
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the readers the repository's name asks, and the refusal printer
 * @param dependencies.git runs one git command
 * @param dependencies.code the project's code repositories
 * @param dependencies.err prints a refusal
 */
export function bareClosesStep(body: string, rest: string[], { git = defaultGit, code, err }: RegionStepDependencies): number | null {
  const closes = extractClosesDeclaration(body);
  if (closes.kind !== "closes") return null;
  const bare = bareClosesRefusal({ rest, references: closesReferences(closes), git, code });
  if (bare === null) return null;
  err(`${bare.refusal}\n`);
  return EXIT_NOTHING_SENT;
}

/**
 * THE REGION CHECK (#2417), pure over its seams: the row's body (`rowBody`, GitHub) and the diff (`git`, the local tree,
 * which #1344/#1446 already require to be the head being sent). `refusal` is the whole text to refuse with, `note` the
 * one line to print when nothing is refused. Both are null only when there is nothing to say: a body whose `Closes` is
 * missing or malformed, which `checkBody` refuses next in its own words.
 *
 * DECISIONS THE ROW MADE AND THE PR STATES: the row is the one `Closes #N` names (several: the union of their
 * Regions); `Closes: none` has no row and so no Region, and says so; a row that cannot be read REFUSES, because the
 * alternative is a check that passes exactly when GitHub is down.
 * A path outside the Region passes only by a declared `Outside-Region:` line, never by an override.
 * The other half of a row that spans repositories is asked before the diff, and its refusal is about the row, not the diff.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies `code` is the project's code
 *   repositories, for which one THIS tree is (`--repo`); `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 * @param dependencies.git runs one git command
 * @param dependencies.rowBody reads a row's body from GitHub
 * @param dependencies.rootFiles the repository's root files, when a test injects them
 * @param dependencies.code `code` is the project's code repositories, for which one THIS tree is (`--repo`)
 * @param dependencies.openPulls `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 */
export function checkRegion(body: string, rest: string[], { git = defaultGit, rowBody, rootFiles, code, openPulls }: RegionDependencies): RegionVerdict {
  const closes = extractClosesDeclaration(body);
  if (closes.kind === "none") {
    return { refusal: null, note: "REGION: not checked -- `Closes: none` names no row, so there is no Region to read." };
  }
  if (closes.kind !== "closes") return { refusal: null, note: null };
  const references = closesReferences(closes);
  const bare = bareClosesRefusal({ rest, references, git, code });
  if (bare !== null) return bare;
  return checkClosedRows(body, rest, { references, git, rowBody, rootFiles, code, openPulls });
}

function checkClosedRows(body: string, rest: string[], dependencies: ClosedRowsDependencies): RegionVerdict {
  const prRepository = flagAfter(rest, "--repo") ?? REPO;
  const rows = dependencies.references.map(referenceName).join(", ");
  const treeKey = treeKeyOf(rest, dependencies.code);
  const root = readTreeRoot(dependencies.git, ["HEAD", `origin/${flagAfter(rest, "--base") ?? "main"}`], dependencies.rootFiles);
  const read = readRegions(dependencies.references, { rowBody: dependencies.rowBody, root, tree: { key: treeKey, repo: prRepository }, code: dependencies.code ?? homeProjectDeclaration().code });
  if (read.kind !== "region") return unreadRegionVerdict(read, rows);
  const otherHalf = dependencies.openPulls ? otherHalfRefusal(read.rows, { prRepo: prRepository, openPulls: dependencies.openPulls }) : null;
  if (otherHalf !== null) return { refusal: otherHalf, note: null };
  return regionVerdictOf(body, rest, { git: dependencies.git, code: dependencies.code, region: read.region, rows, prRepo: prRepository, treeKey });
}

function unreadRegionVerdict(read: RegionFailure, rows: string): RegionVerdict {
  if (read.kind === "no-section") return { refusal: null, note: `REGION: not checked -- row ${read.row} has no Region section to read.` };
  return { refusal: `pr-open: REFUSED -- ${read.why}, so the diff cannot be checked against ${rows}'s Region. `
    + "Retry once GitHub answers. Nothing was sent to GitHub (#2417).", note: null };
}

function regionVerdictOf(body: string, rest: string[], dependencies: DiffRegionDependencies): RegionVerdict {
  const base = `origin/${flagAfter(rest, "--base") ?? "main"}`;
  const diff = changedFilesOrWhy(dependencies.git, base);
  if ("why" in diff) return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${diff.why}), `
    + `so ${dependencies.rows}'s Region cannot be checked. Nothing was sent to GitHub (#2417).`, note: null };
  const { declared, malformed } = outsideRegionDeclarations(body);
  const standing = diff.files.map((file) => standingAgainstRegion(file, { region: dependencies.region, declared, treeKey: dependencies.treeKey }));
  const outside = diff.files.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) return outsideVerdict(rest, dependencies, { base, outside, malformed });
  return { refusal: null, note: regionPassLine({ rows: dependencies.rows, changed: diff.files, standing, base }) };
}

function outsideVerdict(rest: string[], dependencies: DiffRegionDependencies, { base, outside, malformed }: OutsideFacts): RegionVerdict {
  const hint = repositoryFlagHint(rest, dependencies.prRepo, { git: dependencies.git, code: dependencies.code });
  return { refusal: regionRefusalText({ rows: dependencies.rows, outside, region: dependencies.region, base, malformed }) + hint, note: null };
}

function changedFilesOrWhy(git: CommandRead, base: string): ChangedFiles {
  try {
    return { files: git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean) };
  } catch (error) {
    return { why: messageOf(error).split("\n", 1)[0] };
  }
}
